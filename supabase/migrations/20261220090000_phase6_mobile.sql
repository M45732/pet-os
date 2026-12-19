-- Phase 6: Mobile system integration (docs/MOBILE_CAPABILITIES.md).
-- Capabilities follow the installed app: an update that adds a widget, overlay or
-- notification sensor reports it with the next heartbeat. New capabilities get a
-- permission row (granted only for the default set the server passes); permissions
-- the user already chose are never changed. No new tables.

drop function public.app_device_heartbeat(uuid, uuid, text, bigint, boolean, boolean, text, uuid, integer);

create function public.app_device_heartbeat(
  p_user_id uuid, p_device_id uuid, p_token_hash text, p_seq bigint,
  p_foreground boolean, p_user_active boolean, p_client_version text,
  p_auth_session_id uuid default null,
  p_active_ago_ms integer default null,
  p_capabilities jsonb default null,
  p_default_granted jsonb default '[]'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices;
  -- Unchanged from phase 4: activity dated back by the client's measured age.
  v_active_at timestamptz := now() - make_interval(
    secs => least(greatest(coalesce(p_active_ago_ms, 0), 0), 120000) / 1000.0);
begin
  if p_user_id is null or p_device_id is null or p_token_hash is null or p_seq is null
     or p_foreground is null or p_user_active is null then
    raise exception 'missing argument' using errcode = '22004';
  end if;
  if p_capabilities is not null and (jsonb_typeof(p_capabilities) <> 'array'
     or jsonb_array_length(p_capabilities) > 32
     or jsonb_typeof(coalesce(p_default_granted, '[]')) <> 'array') then
    raise exception 'invalid argument' using errcode = '22023';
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

  if p_capabilities is not null then
    delete from public.device_capabilities
      where device_id = p_device_id
        and not (capability = any (array(select jsonb_array_elements_text(p_capabilities))));
    insert into public.device_capabilities (device_id, user_id, capability)
      select distinct p_device_id, p_user_id, c from jsonb_array_elements_text(p_capabilities) c
      on conflict do nothing;
    insert into public.device_permissions (device_id, user_id, permission, granted)
      select distinct p_device_id, p_user_id, c,
             c in (select jsonb_array_elements_text(coalesce(p_default_granted, '[]')))
      from jsonb_array_elements_text(p_capabilities) c
      on conflict do nothing;
  end if;
  return public.presence_snapshot(p_user_id) || jsonb_build_object('now', now());
end $$;

revoke all on function public.app_device_heartbeat(uuid, uuid, text, bigint, boolean, boolean, text, uuid, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.app_device_heartbeat(uuid, uuid, text, bigint, boolean, boolean, text, uuid, integer, jsonb, jsonb)
  to service_role;
