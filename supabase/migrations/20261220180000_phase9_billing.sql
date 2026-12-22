-- Phase 9: plans, entitlements and billing (ADR 0023), operations overview.
-- Billing is prepared but OFF: billing_config.enforce stays false until the owner
-- decides to launch (plan section 27: "Billing wird erst produktiv, wenn MVP und
-- Kostenstruktur validiert sind"). Payment data (cards, invoices) stays with Stripe
-- and the app stores; this database only keeps which plan a user has.

-- ---------------------------------------------------------------- owner switch
create table public.billing_config (
  id boolean primary key default true check (id),
  enforce boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.billing_config (id) values (true);
comment on table public.billing_config is
  'Single row. enforce=false: all features for everyone, only the user''s own AI limits apply.';

-- ---------------------------------------------------------------- entitlements
create table public.entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('stripe', 'revenuecat', 'grant')),
  -- Provider id of the subscription (Stripe sub_…, store original transaction id).
  external_id text not null check (char_length(external_id) between 1 and 200),
  plan text not null check (plan in ('companion', 'agent_pro')),
  status text not null check (status in ('active', 'grace', 'canceled', 'expired')),
  current_period_end timestamptz,
  -- Provider time of the last applied event: older events never overwrite newer state.
  event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, external_id)
);
create index entitlements_user_id_idx on public.entitlements (user_id);

create table public.billing_customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,100}$'),
  created_at timestamptz not null default now()
);

-- Webhook deduplication (providers retry and may deliver twice). No payloads stored.
create table public.billing_events (
  source text not null check (source in ('stripe', 'revenuecat')),
  event_id text not null check (char_length(event_id) between 1 and 200),
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);

alter table public.billing_config enable row level security;
alter table public.entitlements enable row level security;
alter table public.billing_customers enable row level security;
alter table public.billing_events enable row level security;
revoke all on public.billing_config, public.entitlements, public.billing_customers,
  public.billing_events from anon, authenticated;
grant select on public.billing_config, public.entitlements, public.billing_customers to authenticated;
create policy billing_config_select on public.billing_config
  for select to authenticated using (true);
create policy entitlements_select_own on public.entitlements
  for select to authenticated using (user_id = (select auth.uid()));
create policy billing_customers_select_own on public.billing_customers
  for select to authenticated using (user_id = (select auth.uid()));
-- billing_events: no client access at all.

-- ---------------------------------------------------------------- functions (service role)

-- Applies one verified webhook event. Idempotent per (source, event id); ignores
-- events for unknown users and events older than the stored state.
-- Returns 'applied', 'duplicate', 'stale' or 'unknown_user'.
create function public.app_billing_apply(
  p_source text, p_event_id text, p_user_id uuid, p_external_id text, p_plan text,
  p_status text, p_period_end timestamptz, p_event_at timestamptz, p_customer_id text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.entitlements;
begin
  -- Checked before the event is recorded: a retry of an event for a deleted account
  -- must reach the handler again (it cancels such subscriptions).
  if not exists (select 1 from auth.users where id = p_user_id) then return 'unknown_user'; end if;
  insert into public.billing_events (source, event_id) values (p_source, p_event_id)
    on conflict do nothing;
  if not found then return 'duplicate'; end if;

  -- Serialises events of one subscription, also before its row exists, so the
  -- stale-event check below can never be skipped by two concurrent first events.
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_source || ':' || p_external_id, 0));
  select * into v_row from public.entitlements
    where source = p_source and external_id = p_external_id for update;
  if found and v_row.user_id <> p_user_id then
    -- A subscription never moves between accounts through a webhook.
    raise exception 'entitlement belongs to another user' using errcode = 'P0403';
  end if;
  if found and v_row.event_at > p_event_at then return 'stale'; end if;

  insert into public.entitlements as e (user_id, source, external_id, plan, status,
                                        current_period_end, event_at)
    values (p_user_id, p_source, p_external_id, p_plan, p_status, p_period_end, p_event_at)
    on conflict (source, external_id) do update
      set plan = excluded.plan, status = excluded.status,
          current_period_end = excluded.current_period_end, event_at = excluded.event_at,
          updated_at = now();

  if p_customer_id is not null then
    insert into public.billing_customers (user_id, stripe_customer_id)
      values (p_user_id, p_customer_id)
      on conflict (user_id) do update set stripe_customer_id = excluded.stripe_customer_id;
  end if;

  insert into public.audit_logs (user_id, action, target_type, target_id, metadata)
    values (p_user_id, 'billing.entitlement', 'entitlement', p_source || ':' || p_external_id,
            jsonb_build_object('plan', p_plan, 'status', p_status));
  return 'applied';
end $$;

-- Plan state for the worker and the API: owner switch plus the user's entitlements.
create function public.app_billing_state(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enforce', coalesce((select enforce from public.billing_config where id), false),
    'entitlements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'source', source, 'plan', plan, 'status', status,
        'current_period_end', current_period_end, 'updated_at', updated_at)
        order by updated_at desc)
      from public.entitlements where user_id = p_user_id), '[]'::jsonb),
    'stripe_customer_id', (select stripe_customer_id from public.billing_customers
                           where user_id = p_user_id));
$$;

-- Database time for ordering Stripe reconciliations across server instances.
create function public.app_billing_clock() returns timestamptz
language sql volatile security definer set search_path = '' as $$
  select clock_timestamp();
$$;

-- Links a Stripe customer before the first Checkout, so account deletion can find
-- and expire open Checkout sessions. Keeps an existing link; returns the stored id.
create function public.app_billing_set_customer(p_user_id uuid, p_customer_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_id text;
begin
  insert into public.billing_customers (user_id, stripe_customer_id)
    values (p_user_id, p_customer_id)
    on conflict (user_id) do nothing;
  select stripe_customer_id into v_id from public.billing_customers where user_id = p_user_id;
  return v_id;
end $$;

-- Deletes webhook ids older than 90 days (providers retry for at most a few days).
create function public.app_purge_billing_events() returns integer
language sql security definer set search_path = '' as $$
  with d as (delete from public.billing_events where received_at < now() - interval '90 days'
             returning 1)
  select count(*)::integer from d;
$$;

-- ---------------------------------------------------------------- operations (monitoring)
-- Aggregates only, no personal data: queue health and recent failures for alerts
-- (docs/MONITORING.md).
create function public.app_ops_overview() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'checked_at', now(),
    'tasks_pending', (select count(*) from public.agent_tasks where state = 'pending'),
    'tasks_running', (select count(*) from public.agent_tasks where state = 'running'),
    'oldest_pending_seconds', coalesce((
      select extract(epoch from now() - min(run_after))::integer
      from public.agent_tasks where state = 'pending' and run_after <= now()), 0),
    'tasks_failed_last_hour', (select count(*) from public.agent_tasks
                               where state = 'failed' and updated_at > now() - interval '1 hour'),
    'expired_leases', (select count(*) from public.agent_tasks
                       where state = 'running' and lease_expires_at < now()),
    'runs_last_hour', (select count(*) from public.agent_runs
                       where started_at > now() - interval '1 hour'),
    'cost_last_hour_micro_usd', coalesce((select sum(cost_micro_usd) from public.agent_runs
                                          where started_at > now() - interval '1 hour'), 0),
    'devices_online', (select count(*) from public.devices
                       where last_seen_at > now() - interval '75 seconds'),
    'kill_switches', (select coalesce(jsonb_agg(scope) filter (where enabled), '[]'::jsonb)
                      from public.system_kill_switches)
  );
$$;

revoke all on function public.app_billing_apply(text, text, uuid, text, text, text, timestamptz, timestamptz, text)
  from public, anon, authenticated;
revoke all on function public.app_billing_state(uuid) from public, anon, authenticated;
revoke all on function public.app_billing_set_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.app_billing_clock() from public, anon, authenticated;
revoke all on function public.app_purge_billing_events() from public, anon, authenticated;
revoke all on function public.app_ops_overview() from public, anon, authenticated;
grant execute on function public.app_billing_apply(text, text, uuid, text, text, text, timestamptz, timestamptz, text)
  to service_role;
grant execute on function public.app_billing_state(uuid) to service_role;
grant execute on function public.app_billing_set_customer(uuid, text) to service_role;
grant execute on function public.app_billing_clock() to service_role;
grant execute on function public.app_purge_billing_events() to service_role;
grant execute on function public.app_ops_overview() to service_role;
