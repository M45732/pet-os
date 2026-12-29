-- Billing, entitlement and operations tests for 20261220180000_phase9_billing.sql with two
-- users (P, Q), plus repository-wide security invariants. Run by scripts/db-test.sh.
-- Ends with 'ALL PHASE 9 TESTS PASSED'.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

create or replace function pg_temp.expect_error(p_sql text, p_code text, msg text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_code then
      raise exception 'FAILED: % (expected %, got %: %)', msg, p_code, sqlstate, sqlerrm;
    end if;
    raise notice 'ok: %', msg;
    return;
  end;
  raise exception 'FAILED: % (expected error %)', msg, p_code;
end $$;

create or replace function pg_temp.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set role authenticated';
end $$;

create or replace function pg_temp.apply(p_event text, p_user uuid, p_ext text, p_plan text, p_status text,
  p_end timestamptz, p_at timestamptz, p_source text default 'stripe', p_customer text default null)
returns text language sql as $$
  select public.app_billing_apply(p_source, p_event, p_user, p_ext, p_plan, p_status, p_end, p_at, p_customer);
$$;

grant execute on all functions in schema pg_temp to authenticated, anon, service_role;
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('e9e90000-0000-4000-8000-00000000000e', 'p9@example.test'),
  ('f9f90000-0000-4000-8000-00000000000f', 'q9@example.test');

-- ------------------------------------------------ owner switch
select pg_temp.ok((select not enforce from public.billing_config), 'billing is off by default');
select pg_temp.ok((public.app_billing_state('e9e90000-0000-4000-8000-00000000000e') ->> 'enforce') = 'false'
                  and jsonb_array_length(public.app_billing_state('e9e90000-0000-4000-8000-00000000000e') -> 'entitlements') = 0,
                  'state without entitlements');

-- ------------------------------------------------ applying events
select pg_temp.ok(pg_temp.apply('evt_1', 'e9e90000-0000-4000-8000-00000000000e', 'sub_1', 'companion', 'active',
  now() + interval '30 days', '2026-12-20T10:00:00Z', 'stripe', 'cus_P1') = 'applied', 'a subscription is applied');
select pg_temp.ok(pg_temp.apply('evt_1', 'e9e90000-0000-4000-8000-00000000000e', 'sub_1', 'companion', 'expired',
  null, '2026-12-20T11:00:00Z') = 'duplicate', 'a redelivered event is ignored');
select pg_temp.ok(pg_temp.apply('evt_2', 'e9e90000-0000-4000-8000-00000000000e', 'sub_1', 'agent_pro', 'active',
  now() + interval '30 days', '2026-12-20T12:00:00Z') = 'applied', 'an upgrade is applied');
select pg_temp.ok(pg_temp.apply('evt_3', 'e9e90000-0000-4000-8000-00000000000e', 'sub_1', 'companion', 'expired',
  null, '2026-12-20T11:30:00Z') = 'stale', 'an older event does not overwrite newer state');
select pg_temp.ok((select plan = 'agent_pro' and status = 'active' from public.entitlements where external_id = 'sub_1'),
                  'the newest state is kept');
select pg_temp.ok((select stripe_customer_id = 'cus_P1' from public.billing_customers
                   where user_id = 'e9e90000-0000-4000-8000-00000000000e'), 'the Stripe customer is linked');
select pg_temp.ok(pg_temp.apply('evt_4', '00000000-0000-4000-8000-0000000000aa', 'sub_x', 'companion', 'active',
  null, now()) = 'unknown_user', 'events for unknown users are ignored');
select pg_temp.ok(pg_temp.apply('evt_4', '00000000-0000-4000-8000-0000000000aa', 'sub_x', 'companion', 'active',
  null, now()) = 'unknown_user', 'a retried event for an unknown user is not swallowed as a duplicate');
select pg_temp.expect_error($$select pg_temp.apply('evt_5', 'f9f90000-0000-4000-8000-00000000000f', 'sub_1',
  'agent_pro', 'active', null, now())$$, 'P0403', 'a subscription cannot move to another account');
select pg_temp.ok(pg_temp.apply('rc_1', 'f9f90000-0000-4000-8000-00000000000f', 'otx_9', 'companion', 'active',
  now() + interval '30 days', now(), 'revenuecat') = 'applied', 'a store purchase is applied');
select pg_temp.expect_error($$select pg_temp.apply('rc_2', 'f9f90000-0000-4000-8000-00000000000f', 'otx_9',
  'gold', 'active', null, now(), 'revenuecat')$$, '23514', 'unknown plans are rejected');
select pg_temp.ok((select count(*) = 3 from public.audit_logs where action = 'billing.entitlement'
                   and user_id in ('e9e90000-0000-4000-8000-00000000000e', 'f9f90000-0000-4000-8000-00000000000f')),
                  'applied changes are audited');
select pg_temp.ok(jsonb_array_length(public.app_billing_state('e9e90000-0000-4000-8000-00000000000e') -> 'entitlements') = 1
                  and public.app_billing_state('e9e90000-0000-4000-8000-00000000000e') ->> 'stripe_customer_id' = 'cus_P1',
                  'billing state lists the entitlement and customer');
select pg_temp.ok(public.app_billing_set_customer('e9e90000-0000-4000-8000-00000000000e', 'cus_Other') = 'cus_P1',
                  'an existing customer link is kept');
select pg_temp.ok(public.app_billing_set_customer('f9f90000-0000-4000-8000-00000000000f', 'cus_Q1') = 'cus_Q1',
                  'a customer is linked before the first checkout');
delete from public.billing_customers where user_id = 'f9f90000-0000-4000-8000-00000000000f';

-- ------------------------------------------------ RLS with two users
select pg_temp.as_user('e9e90000-0000-4000-8000-00000000000e');
select pg_temp.ok((select count(*) = 1 from public.entitlements), 'P sees only own entitlements');
select pg_temp.ok((select count(*) = 1 from public.billing_customers), 'P sees only own customer link');
select pg_temp.ok((select count(*) = 1 from public.billing_config), 'everyone can read the billing switch');
select pg_temp.expect_error($$select count(*) from public.billing_events$$, '42501', 'webhook ids are not readable');
select pg_temp.expect_error($$insert into public.entitlements (user_id, source, external_id, plan, status, event_at)
  values ('e9e90000-0000-4000-8000-00000000000e', 'grant', 'free-lunch', 'agent_pro', 'active', now())$$,
  '42501', 'clients cannot grant themselves a plan');
select pg_temp.expect_error($$update public.entitlements set plan = 'agent_pro'$$, '42501', 'clients cannot change plans');
select pg_temp.expect_error($$update public.billing_config set enforce = false$$, '42501', 'clients cannot switch billing');
select pg_temp.expect_error($$select public.app_billing_apply('stripe', 'x', 'e9e90000-0000-4000-8000-00000000000e',
  'x', 'agent_pro', 'active', null, now(), null)$$, '42501', 'clients cannot apply webhook events');
select pg_temp.expect_error($$select public.app_ops_overview()$$, '42501', 'clients cannot read operations data');
select pg_temp.expect_error($$select public.app_billing_clock()$$, '42501', 'clients cannot call billing internals');
select pg_temp.expect_error($$select public.app_billing_set_customer('e9e90000-0000-4000-8000-00000000000e', 'cus_X')$$,
  '42501', 'clients cannot link customers');
reset role;
select pg_temp.as_user('f9f90000-0000-4000-8000-00000000000f');
select pg_temp.ok((select count(*) = 1 from public.entitlements where source = 'revenuecat'), 'Q sees own store purchase');
select pg_temp.ok((select count(*) = 0 from public.billing_customers), 'Q sees no customer link of P');
reset role;

-- ------------------------------------------------ operations and retention
select pg_temp.ok((public.app_ops_overview() ? 'tasks_pending') and (public.app_ops_overview() ? 'oldest_pending_seconds'),
                  'operations overview has queue figures');
update public.billing_events set received_at = now() - interval '100 days' where event_id = 'evt_1';
select pg_temp.ok(public.app_purge_billing_events() >= 1, 'old webhook ids are purged');

-- ------------------------------------------------ repository-wide invariants (security review)
select pg_temp.ok((select count(*) = 0 from pg_tables where schemaname = 'public' and not rowsecurity),
                  'every table in public has row level security enabled');
select pg_temp.ok((select count(*) = 0 from information_schema.role_table_grants
                   where table_schema = 'public' and grantee in ('anon', 'authenticated')
                     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
                  'clients have no direct write grants on any table (writes are commands)');
select pg_temp.ok((select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname like 'app\_%'
                     and has_function_privilege('authenticated', p.oid, 'execute')),
                  'no app_* function is executable by clients');
select pg_temp.ok((select bool_and(has_table_privilege('service_role', t, 'select'))
                   from unnest(array['public.pets', 'public.pet_states', 'public.pet_activities',
                                     'public.adventures', 'public.billing_config']) t),
                  'the service role can read the tables the API reads directly');
select pg_temp.ok((select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.prosecdef
                     and not coalesce(array_to_string(p.proconfig, ',') like '%search_path=%', false)),
                  'every security definer function pins its search_path');

-- ------------------------------------------------ task queue: one running task per user (load-test fix)
select public.app_commit_pet_command('f9f90000-0000-4000-8000-00000000000f', gen_random_uuid(), 'h', 'pet.create',
  'f9f9aaaa-0000-4000-8000-00000000000f', null, '{"name":"Qix","species_id":"puff"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', now()), '[]', '[]', '[]');
select public.app_enqueue_task('f9f90000-0000-4000-8000-00000000000f', 'f9f9aaaa-0000-4000-8000-00000000000f',
  'chat.reply', '{}', 'q9-1');
select public.app_enqueue_task('f9f90000-0000-4000-8000-00000000000f', 'f9f9aaaa-0000-4000-8000-00000000000f',
  'chat.reply', '{}', 'q9-2');
select pg_temp.ok(jsonb_array_length(public.app_claim_tasks('w9', 10, 30)) = 1, 'a claim takes one task per user');
select pg_temp.ok(jsonb_array_length(public.app_claim_tasks('w9b', 10, 30)) = 0, 'a second worker waits for that user');
select pg_temp.expect_error($$update public.agent_tasks set state = 'running', lease_owner = 'x',
  lease_expires_at = now() + interval '1 minute'
  where user_id = 'f9f90000-0000-4000-8000-00000000000f' and state = 'pending'$$,
  '23505', 'the database refuses a second running task of the same user');

-- ------------------------------------------------ deletion
delete from auth.users where id = 'e9e90000-0000-4000-8000-00000000000e';
select pg_temp.ok((select (select count(*) from public.entitlements where user_id = 'e9e90000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.billing_customers where user_id = 'e9e90000-0000-4000-8000-00000000000e')
                   = 0), 'deletion cascades to entitlements and customer link');
delete from auth.users where id = 'f9f90000-0000-4000-8000-00000000000f';

do $$ begin raise notice 'ALL PHASE 9 TESTS PASSED'; end $$;
