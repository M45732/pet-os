-- Phase 4: cross-device presence. Devices, capabilities, permissions and the pet's
-- presence (primary body). docs/DEVICE_PROTOCOL.md, ADR 0016.
-- The API computes presence with @pet-agent/core and commits it through the app_*
-- functions below (service role only); clients only read their own rows.

-- ---------------------------------------------------------------- devices
create table public.devices (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('web', 'windows', 'macos', 'linux', 'ios', 'android')),
  name text not null check (char_length(name) between 1 and 50),
  client_version text not null check (client_version ~ '^[0-9A-Za-z.+-]{1,40}$'),
  protocol_version integer not null check (protocol_version >= 1),
  status text not null default 'active' check (status in ('active', 'disabled')),
  priority smallint not null default 50 check (priority between 0 and 100),
  -- sha256 (hex) of the device secret; the secret itself never reaches the server's storage.
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Supabase auth session that registered the device; deleted on unpair (refresh token revoked).
  auth_session_id uuid,
  last_seq bigint not null default 0 check (last_seq >= 0),
  foreground boolean not null default false,
  last_seen_at timestamptz,
  last_activity_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index devices_user_id_idx on public.devices (user_id);
create trigger devices_set_updated_at before update on public.devices
  for each row execute function public.set_updated_at();

create table public.device_capabilities (
  device_id uuid not null references public.devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  capability text not null check (capability ~ '^[a-z]+\.[a-z_]+$'),
  primary key (device_id, capability)
);
create index device_capabilities_user_id_idx on public.device_capabilities (user_id);

create table public.device_permissions (
  device_id uuid not null references public.devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  permission text not null check (permission ~ '^[a-z]+\.[a-z_]+$'),
  granted boolean not null,
  updated_at timestamptz not null default now(),
  primary key (device_id, permission)
);
create index device_permissions_user_id_idx on public.device_permissions (user_id);

-- ---------------------------------------------------------------- presence (one row per pet)
create table public.presence_sessions (
  pet_id uuid primary key references public.pets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary_device_id uuid references public.devices (id) on delete set null,
  manual_device_id uuid references public.devices (id) on delete set null,
  reason text not null check (reason ~ '^[a-z_]{2,30}$'),
  since timestamptz,
  version bigint not null check (version >= 1),
  last_transition jsonb check (last_transition is null or jsonb_typeof(last_transition) = 'object'),
  updated_at timestamptz not null default now()
);
create index presence_sessions_user_id_idx on public.presence_sessions (user_id);
create index presence_sessions_primary_device_id_idx on public.presence_sessions (primary_device_id);
create index presence_sessions_manual_device_id_idx on public.presence_sessions (manual_device_id);
create trigger presence_sessions_set_updated_at before update on public.presence_sessions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- RLS
alter table public.devices enable row level security;
alter table public.device_capabilities enable row level security;
alter table public.device_permissions enable row level security;
alter table public.presence_sessions enable row level security;

revoke all on public.devices, public.device_capabilities, public.device_permissions,
  public.presence_sessions from anon, authenticated;
-- Column grant: token_hash, auth_session_id and last_seq stay invisible to clients.
grant select (id, user_id, platform, name, client_version, protocol_version, status, priority,
              foreground, last_seen_at, last_activity_at, created_at, updated_at)
  on public.devices to authenticated;
grant select on public.device_capabilities, public.device_permissions, public.presence_sessions
  to authenticated;

create policy devices_select_own on public.devices
  for select to authenticated using (user_id = (select auth.uid()));
create policy device_capabilities_select_own on public.device_capabilities
  for select to authenticated using (user_id = (select auth.uid()));
create policy device_permissions_select_own on public.device_permissions
  for select to authenticated using (user_id = (select auth.uid()));
create policy presence_sessions_select_own on public.presence_sessions
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- helpers
-- A device as clients may see it (no token hash, session or sequence).
create function public.device_public_json(p_device public.devices) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(p_device) - 'token_hash' - 'auth_session_id' - 'last_seq';
$$;

-- Everything the presence engine needs for one user, in one consistent read.
create function public.presence_snapshot(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'devices', coalesce((select jsonb_agg(public.device_public_json(d) order by d.created_at, d.id)
                         from public.devices d where d.user_id = p_user_id), '[]'),
    'capabilities', coalesce((select jsonb_agg(jsonb_build_object('device_id', c.device_id, 'capability', c.capability))
                              from public.device_capabilities c where c.user_id = p_user_id), '[]'),
    'permissions', coalesce((select jsonb_agg(jsonb_build_object('device_id', p.device_id,
                                                                 'permission', p.permission, 'granted', p.granted))
                             from public.device_permissions p where p.user_id = p_user_id), '[]'),
    'pet_id', (select p.id from public.pets p where p.user_id = p_user_id order by p.created_at limit 1),
    'presence', (select to_jsonb(s) from public.presence_sessions s
                 join public.pets p on p.id = s.pet_id
                 where s.user_id = p_user_id order by p.created_at limit 1)
  );
$$;

-- Shared idempotency handling for device commands (ADR 0010).
create function public.device_command_replay(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_command text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.command_requests;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || p_idempotency_key::text, 0));
  delete from public.command_requests where user_id = p_user_id and expires_at <= now();
  select * into v_existing from public.command_requests
    where user_id = p_user_id and idempotency_key = p_idempotency_key and expires_at > now();
  if not found then return null; end if;
  if v_existing.command <> p_command or v_existing.request_hash <> p_request_hash then
    raise exception 'idempotency key reused with a different request' using errcode = 'P0409';
  end if;
  return v_existing.response || jsonb_build_object('replayed', true);
end $$;

-- ---------------------------------------------------------------- device.register
-- p_device: {"id","platform","name","client_version","protocol_version",
--            "capabilities":[...], "permissions":[{"permission","granted"}]}
create function public.app_register_device(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text,
  p_device jsonb, p_token_hash text, p_auth_session_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_device public.devices;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_device is null
     or p_token_hash is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'device.register');
  if v_replay is not null then return v_replay; end if;

  perform pg_advisory_xact_lock(hashtextextended('devices:' || p_user_id::text, 0));
  if (select count(*) from public.devices where user_id = p_user_id) >= 20 then
    raise exception 'too many devices' using errcode = 'P0429';
  end if;

  insert into public.devices (id, user_id, platform, name, client_version, protocol_version,
                              token_hash, auth_session_id)
    values ((p_device ->> 'id')::uuid, p_user_id, p_device ->> 'platform', p_device ->> 'name',
            p_device ->> 'client_version', (p_device ->> 'protocol_version')::integer,
            p_token_hash, p_auth_session_id)
    returning * into v_device;
  insert into public.device_capabilities (device_id, user_id, capability)
    select v_device.id, p_user_id, c from jsonb_array_elements_text(coalesce(p_device -> 'capabilities', '[]')) c;
  insert into public.device_permissions (device_id, user_id, permission, granted)
    select v_device.id, p_user_id, p ->> 'permission', (p ->> 'granted')::boolean
    from jsonb_array_elements(coalesce(p_device -> 'permissions', '[]')) p;
  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'device.register', 'device', v_device.id::text,
            jsonb_build_object('platform', v_device.platform));

  v_response := jsonb_build_object('device', public.device_public_json(v_device), 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'device.register', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- heartbeat
-- Authenticates the device by token hash, rejects replays (seq must grow) and
-- returns the user's presence snapshot for the engine. Disabled devices may
-- still beat (to learn their status) but never become primary.
-- p_auth_session_id: the session of the current request. A device keeps its token
-- across sign-out and sign-in, so the latest session is recorded here and ends on unpair.
create function public.app_device_heartbeat(
  p_user_id uuid, p_device_id uuid, p_token_hash text, p_seq bigint,
  p_foreground boolean, p_user_active boolean, p_client_version text,
  p_auth_session_id uuid default null,
  p_active_ago_ms integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices;
  -- When the user last interacted, as the client measured it (clamped to the
  -- activity window), so the window is not applied twice (once on the client,
  -- once again from the heartbeat time).
  v_active_at timestamptz := now() - make_interval(
    secs => least(greatest(coalesce(p_active_ago_ms, 0), 0), 120000) / 1000.0);
begin
  if p_user_id is null or p_device_id is null or p_token_hash is null or p_seq is null
     or p_foreground is null or p_user_active is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  select * into v_device from public.devices
    where id = p_device_id and user_id = p_user_id for update;
  if not found or v_device.token_hash <> p_token_hash then
    -- Same answer for unknown device and wrong token (no probing).
    raise exception 'device not authorised' using errcode = 'P0403';
  end if;
  if p_seq <= v_device.last_seq then
    raise exception 'heartbeat replayed' using errcode = 'P0412';
  end if;
  update public.devices set
    last_seq = p_seq,
    foreground = p_foreground,
    last_seen_at = now(),
    last_activity_at = case when p_user_active
                            then greatest(v_active_at, coalesce(last_activity_at, v_active_at))
                            else last_activity_at end,
    client_version = coalesce(p_client_version, client_version),
    auth_session_id = coalesce(p_auth_session_id, auth_session_id)
  where id = p_device_id;
  return public.presence_snapshot(p_user_id) || jsonb_build_object('now', now());
end $$;

-- ---------------------------------------------------------------- presence commit
-- Optimistic concurrency on presence_sessions.version (P0410 when stale).
-- p_state: {"primary_device_id","manual_device_id","reason","since","version","last_transition"}
-- With p_idempotency_key (command presence.select) the response is stored for replays.
create function public.app_commit_presence(
  p_user_id uuid, p_pet_id uuid, p_expected_version bigint, p_state jsonb,
  p_idempotency_key uuid, p_request_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_current public.presence_sessions;
  v_row public.presence_sessions;
  v_response jsonb;
  v_primary uuid := (p_state ->> 'primary_device_id')::uuid;
  v_manual uuid := (p_state ->> 'manual_device_id')::uuid;
begin
  if p_user_id is null or p_pet_id is null or p_expected_version is null or p_state is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_idempotency_key is not null then
    v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'presence.select');
    if v_replay is not null then return v_replay; end if;
  end if;
  -- Lock the pet row: serialises presence commits for this pet, including the very
  -- first one, where no presence_sessions row exists yet to lock.
  perform 1 from public.pets where id = p_pet_id and user_id = p_user_id for no key update;
  if not found then
    raise exception 'pet not found' using errcode = 'P0404';
  end if;
  if (v_primary is not null and not exists (select 1 from public.devices where id = v_primary and user_id = p_user_id))
     or (v_manual is not null and not exists (select 1 from public.devices where id = v_manual and user_id = p_user_id)) then
    raise exception 'device not found' using errcode = 'P0404';
  end if;
  if (p_state ->> 'version')::bigint <> p_expected_version + 1 then
    raise exception 'version must advance by one' using errcode = '22023';
  end if;

  select * into v_current from public.presence_sessions where pet_id = p_pet_id for update;
  if coalesce(v_current.version, 0) <> p_expected_version then
    raise exception 'stale presence version' using errcode = 'P0410';
  end if;

  insert into public.presence_sessions (pet_id, user_id, primary_device_id, manual_device_id, reason,
                                        since, version, last_transition)
    values (p_pet_id, p_user_id, v_primary, v_manual, p_state ->> 'reason',
            (p_state ->> 'since')::timestamptz, (p_state ->> 'version')::bigint,
            case when jsonb_typeof(p_state -> 'last_transition') = 'object' then p_state -> 'last_transition' end)
  on conflict (pet_id) do update set
    primary_device_id = excluded.primary_device_id,
    manual_device_id = excluded.manual_device_id,
    reason = excluded.reason,
    since = excluded.since,
    version = excluded.version,
    last_transition = excluded.last_transition
  where public.presence_sessions.version = p_expected_version
  returning * into v_row;
  if not found then
    raise exception 'stale presence version' using errcode = 'P0410';
  end if;

  insert into public.events (type, user_id, pet_id, device_id, source, payload, correlation_id,
                             idempotency_key, sensitivity)
    values ('device.presence.changed', p_user_id, p_pet_id, v_primary, 'server',
            jsonb_build_object('version', v_row.version, 'primaryDeviceId', v_primary,
                               'manualDeviceId', v_manual, 'reason', v_row.reason,
                               'transition', v_row.last_transition),
            coalesce(p_idempotency_key, gen_random_uuid()), p_idempotency_key::text, 'low');

  v_response := jsonb_build_object('presence', to_jsonb(v_row), 'replayed', false);
  if p_idempotency_key is not null then
    insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
      values (p_user_id, p_idempotency_key, 'presence.select', p_request_hash, v_response);
  end if;
  return v_response;
end $$;

-- ---------------------------------------------------------------- device.update
-- p_patch: subset of {"name","priority","status"}; p_permissions: [{"permission","granted"}]
-- (only for capabilities the device reported).
create function public.app_update_device(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_device_id uuid,
  p_patch jsonb, p_permissions jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_device public.devices;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_device_id is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_patch, '{}')) k
             where k not in ('name', 'priority', 'status'))
     or jsonb_typeof(coalesce(p_permissions, '[]')) <> 'array' then
    raise exception 'invalid payload' using errcode = '22023';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'device.update');
  if v_replay is not null then return v_replay; end if;

  update public.devices set
    name = coalesce(p_patch ->> 'name', name),
    priority = coalesce((p_patch ->> 'priority')::smallint, priority),
    status = coalesce(p_patch ->> 'status', status)
  where id = p_device_id and user_id = p_user_id
  returning * into v_device;
  if not found then raise exception 'device not found' using errcode = 'P0404'; end if;

  if exists (select 1 from jsonb_array_elements(coalesce(p_permissions, '[]')) p
             where not exists (select 1 from public.device_capabilities c
                               where c.device_id = p_device_id and c.capability = p ->> 'permission')) then
    raise exception 'capability not reported' using errcode = '22023';
  end if;
  insert into public.device_permissions (device_id, user_id, permission, granted)
    select p_device_id, p_user_id, p ->> 'permission', (p ->> 'granted')::boolean
    from jsonb_array_elements(coalesce(p_permissions, '[]')) p
  on conflict (device_id, permission) do update set granted = excluded.granted, updated_at = now();

  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'device.update', 'device', p_device_id::text,
            jsonb_build_object('fields', (select coalesce(jsonb_agg(k), '[]') from jsonb_object_keys(coalesce(p_patch, '{}')) k),
                               'permissions', coalesce(p_permissions, '[]')));

  v_response := jsonb_build_object('device', public.device_public_json(v_device), 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'device.update', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- device.revoke (unpair)
-- Deletes the device (token gone, capabilities and permissions cascade, presence
-- references are cleared) and the auth session that registered it, which revokes
-- that session's refresh tokens. Access tokens already issued stay valid until
-- they expire, but can no longer act as this device.
create function public.app_revoke_device(
  p_user_id uuid, p_idempotency_key uuid, p_request_hash text, p_device_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_replay jsonb;
  v_device public.devices;
  v_response jsonb;
begin
  if p_user_id is null or p_idempotency_key is null or p_request_hash is null or p_device_id is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  v_replay := public.device_command_replay(p_user_id, p_idempotency_key, p_request_hash, 'device.revoke');
  if v_replay is not null then return v_replay; end if;

  delete from public.devices where id = p_device_id and user_id = p_user_id returning * into v_device;
  if not found then raise exception 'device not found' using errcode = 'P0404'; end if;
  if v_device.auth_session_id is not null and to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where id = $1 and user_id = $2'
      using v_device.auth_session_id, p_user_id;
  end if;
  insert into public.audit_logs (user_id, action, target_type, target_id)
    values (p_user_id, 'device.revoke', 'device', p_device_id::text);

  v_response := jsonb_build_object('revoked', true, 'deviceId', p_device_id, 'replayed', false);
  insert into public.command_requests (user_id, idempotency_key, command, request_hash, response)
    values (p_user_id, p_idempotency_key, 'device.revoke', p_request_hash, v_response);
  return v_response;
end $$;

-- ---------------------------------------------------------------- realtime hint
-- Presence events carry presenceVersion; stateVersion is 0 for events without a
-- life-state change, so pet clients do not refetch for them.
create or replace function public.broadcast_pet_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pet_id is not null then
    perform realtime.send(
      jsonb_strip_nulls(jsonb_build_object(
        'eventId', new.id, 'type', new.type, 'petId', new.pet_id,
        'stateVersion', coalesce(new.state_version, 0),
        'presenceVersion', case when new.type = 'device.presence.changed'
                                then (new.payload ->> 'version')::bigint end)),
      new.type,
      'pet:' || new.pet_id::text,
      true
    );
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.device_public_json(public.devices) from public, anon, authenticated;
revoke all on function public.presence_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.device_command_replay(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.app_register_device(uuid, uuid, text, jsonb, text, uuid) from public, anon, authenticated;
revoke all on function public.app_device_heartbeat(uuid, uuid, text, bigint, boolean, boolean, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.app_commit_presence(uuid, uuid, bigint, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.app_update_device(uuid, uuid, text, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.app_revoke_device(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.presence_snapshot(uuid) to service_role;
grant execute on function public.app_register_device(uuid, uuid, text, jsonb, text, uuid) to service_role;
grant execute on function public.app_device_heartbeat(uuid, uuid, text, bigint, boolean, boolean, text, uuid, integer) to service_role;
grant execute on function public.app_commit_presence(uuid, uuid, bigint, jsonb, uuid, text) to service_role;
grant execute on function public.app_update_device(uuid, uuid, text, uuid, jsonb, jsonb) to service_role;
grant execute on function public.app_revoke_device(uuid, uuid, text, uuid) to service_role;
