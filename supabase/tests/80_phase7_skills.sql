-- Skill, reminder, schedule and integration tests for 20261220120000_phase7_skills.sql
-- with two users (M, N). Run by scripts/db-test.sh. Ends with 'ALL PHASE 7 TESTS PASSED'.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

create or replace function pg_temp.expect_error(p_sql text, p_code text, msg text) returns void language plpgsql as $$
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

grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

set client_min_messages = notice;

insert into auth.users (id, email) values
  ('e7e70000-0000-4000-8000-00000000000e', 'm@example.test'),
  ('f7f70000-0000-4000-8000-00000000000f', 'n@example.test');
select public.app_commit_pet_command('e7e70000-0000-4000-8000-00000000000e', gen_random_uuid(), 'h', 'pet.create',
  'e7e7aaaa-0000-4000-8000-00000000000e', null, '{"name":"Moss","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]');
select public.app_commit_pet_command('f7f70000-0000-4000-8000-00000000000f', gen_random_uuid(), 'h', 'pet.create',
  'f7f7aaaa-0000-4000-8000-00000000000f', null, '{"name":"Nim","species_id":"sprout"}', null,
  jsonb_build_object('rulesVersion', 1, 'simulatedUntil', '2026-12-20T10:00:00Z'), '[]', '[]', '[]');

-- ------------------------------------------------ skills
select public.app_skill_update('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000001', 's1',
  '{"skill_id":"calendar_reader","version":"1.0.0","default_installed":false}',
  '{"installed":true,"permissions":{"calendar.read":true}}');
select pg_temp.ok((select installed and enabled and permissions = '{"calendar.read":true}'
                   from public.installed_skills where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                     and skill_id = 'calendar_reader'), 'installing a skill enables it with the granted permission');
select pg_temp.ok((public.app_skill_update('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000001',
  's1', '{"skill_id":"calendar_reader","version":"1.0.0","default_installed":false}',
  '{"installed":true,"permissions":{"calendar.read":true}}') ->> 'replayed')::boolean, 'skill.update replays');
select pg_temp.expect_error($$select public.app_skill_update('e7e70000-0000-4000-8000-00000000000e',
  'e7000000-0000-4000-8000-000000000001', 's1-other', '{"skill_id":"calendar_reader","version":"1.0.0"}',
  '{"enabled":false}')$$, 'P0409', 'reused key with another request is rejected');
select public.app_skill_update('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000002', 's2',
  '{"skill_id":"calendar_reader","version":"1.0.0","default_installed":false}', '{"installed":false}');
select pg_temp.ok((select not installed and not enabled and permissions = '{}'
                   from public.installed_skills where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                     and skill_id = 'calendar_reader'), 'uninstalling disables and revokes permissions');
select public.app_skill_update('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000003', 's3',
  '{"skill_id":"reminder","version":"1.0.0","default_installed":true}', '{"permissions":{"reminders.write":true}}');
select pg_temp.ok((select installed and enabled from public.installed_skills
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e' and skill_id = 'reminder'),
                  'a default skill row starts installed');
select pg_temp.expect_error($$select public.app_skill_update('e7e70000-0000-4000-8000-00000000000e',
  gen_random_uuid(), 'x', '{"skill_id":"reminder","version":"1.0.0"}', '{"owner":"n"}')$$, '22023',
  'unknown patch keys are rejected');

-- ------------------------------------------------ reminders
select public.app_reminder_create('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000010', 'r1',
  jsonb_build_object('text', 'Tee trinken', 'due_at', now() + interval '1 hour', 'recurrence', 'none',
                     'timezone', 'Europe/Berlin'));
select pg_temp.ok((select count(*) = 1 from public.reminders where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                   and source = 'user' and pet_id = 'e7e7aaaa-0000-4000-8000-00000000000e'), 'reminder created for the user''s pet');
select pg_temp.expect_error($$select public.app_reminder_create('e7e70000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'x', jsonb_build_object('text', 'x', 'due_at', now() + interval '1 hour', 'timezone', 'Mars/Olympus'))$$, '22023',
  'unknown time zones are rejected');
select pg_temp.expect_error($$select public.app_reminder_create('e7e70000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'x', jsonb_build_object('text', 'x', 'due_at', now() - interval '1 day', 'timezone', 'UTC'))$$, '22023',
  'reminders in the past are rejected');
select pg_temp.expect_error($$select public.app_reminder_create('e7e70000-0000-4000-8000-00000000000e', gen_random_uuid(),
  'x', jsonb_build_object('text', e'a\u0007b', 'due_at', now() + interval '1 hour', 'timezone', 'UTC'))$$, '22023',
  'control characters are rejected');

-- due ones (inserted directly to sit in the past): one-off and daily over a DST-free span
insert into public.reminders (id, user_id, pet_id, text, due_at, recurrence, timezone, local_time, source) values
  ('e7000000-0000-4000-8000-0000000000a1', 'e7e70000-0000-4000-8000-00000000000e', 'e7e7aaaa-0000-4000-8000-00000000000e',
   'Pflanzen gießen', now() - interval '5 minutes', 'none', 'Europe/Berlin',
   ((now() - interval '5 minutes') at time zone 'Europe/Berlin')::time, 'user'),
  ('e7000000-0000-4000-8000-0000000000a2', 'e7e70000-0000-4000-8000-00000000000e', 'e7e7aaaa-0000-4000-8000-00000000000e',
   'Vitamine', '2026-12-01 08:00:00+01', 'daily', 'Europe/Berlin', '08:00', 'user'),
  ('e7000000-0000-4000-8000-0000000000a3', 'f7f70000-0000-4000-8000-00000000000f', 'f7f7aaaa-0000-4000-8000-00000000000f',
   'Laufen', '2026-03-28 07:00:00+01', 'weekly', 'Europe/Berlin', '07:00', 'user'),
  -- 02:30 did not exist on 2026-03-29 in Berlin, so that occurrence sat at 03:30 CEST.
  ('e7000000-0000-4000-8000-0000000000a4', 'e7e70000-0000-4000-8000-00000000000e', 'e7e7aaaa-0000-4000-8000-00000000000e',
   'Nachtmedizin', '2026-03-29 03:30:00+02', 'daily', 'Europe/Berlin', '02:30', 'user');
select pg_temp.ok(public.app_deliver_due_reminders(100) = 4, 'four due reminders delivered');
select pg_temp.ok((select state = 'delivered' and delivered_at is not null from public.reminders
                   where id = 'e7000000-0000-4000-8000-0000000000a1'), 'one-off reminder is delivered');
select pg_temp.ok((select state = 'scheduled' and due_at > now()
                          and to_char(due_at at time zone 'Europe/Berlin', 'HH24:MI') = '08:00'
                   from public.reminders where id = 'e7000000-0000-4000-8000-0000000000a2'),
                  'daily reminder moves to the next 08:00 local');
select pg_temp.ok((select to_char(due_at at time zone 'Europe/Berlin', 'HH24:MI Dy') = '07:00 Sat'
                   from public.reminders where id = 'e7000000-0000-4000-8000-0000000000a3'),
                  'weekly reminder keeps local time across DST changes');
select pg_temp.ok((select to_char(due_at at time zone 'Europe/Berlin', 'HH24:MI') = '02:30'
                   from public.reminders where id = 'e7000000-0000-4000-8000-0000000000a4'),
                  'a time moved by a DST gap returns to the requested local time');
select pg_temp.ok((select count(*) = 3 from public.chat_messages where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                   and kind = 'reminder' and not ai_generated), 'deliveries are pet messages, not AI generated');
select pg_temp.ok((select count(*) >= 2 from public.events where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                   and type = 'chat.message.created'), 'deliveries emit chat events');
select pg_temp.ok(public.app_deliver_due_reminders(100) = 0, 'nothing delivered twice');
select public.app_reminder_cancel('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-0000000000a2', 'user');
select pg_temp.expect_error($$select public.app_reminder_cancel('f7f70000-0000-4000-8000-00000000000f',
  'e7000000-0000-4000-8000-0000000000a2', 'user')$$, 'P0404', 'N cannot cancel M''s reminder');
select pg_temp.expect_error($$select public.app_reminder_cancel('e7e70000-0000-4000-8000-00000000000e',
  'e7000000-0000-4000-8000-0000000000a2', 'user')$$, 'P0410', 'cancelling twice is rejected');

-- ------------------------------------------------ schedules
select pg_temp.ok(public.schedule_next_run('07:30', 'Europe/Berlin', '{1}', '2026-12-20 12:00:00+01')
                  = '2026-12-21 07:30:00+01', 'next run: Monday 07:30 local');
select pg_temp.ok(public.schedule_next_run('07:30', 'Europe/Berlin', '{1,2,3,4,5,6,7}', '2026-12-21 07:00:00+01')
                  = '2026-12-21 07:30:00+01', 'next run later the same day');
select pg_temp.ok(public.schedule_next_run('02:30', 'Europe/Berlin', '{7}', '2027-03-27 12:00:00+01')
                  is not null, 'a time in the DST gap still yields a run');
select public.app_schedule_upsert('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000020', 'u1',
  '{"kind":"daily_briefing","local_time":"07:30","timezone":"Europe/Berlin","weekdays":[1,2,3,4,5],"enabled":true}');
select pg_temp.ok((select next_run_at > now() from public.schedules
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e'), 'upsert computes the next run');
select public.app_schedule_upsert('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000021', 'u2',
  '{"kind":"daily_briefing","local_time":"08:00","timezone":"Europe/Berlin","weekdays":[1,2,3,4,5,6,7],"enabled":true}');
select pg_temp.ok((select count(*) = 1 and min(local_time) = '08:00' from public.schedules
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e'), 'one schedule per kind');
update public.schedules set next_run_at = now() - interval '1 minute' where user_id = 'e7e70000-0000-4000-8000-00000000000e';
select pg_temp.ok(public.app_fire_due_schedules(10) = 1, 'a due schedule fires');
select pg_temp.ok((select count(*) = 1 from public.agent_tasks where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                   and type = 'schedule.run' and state = 'pending'), 'schedule.run task enqueued');
select pg_temp.ok((select next_run_at > now() and last_run_at is not null from public.schedules
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e'), 'schedule advanced');
select pg_temp.ok(public.app_fire_due_schedules(10) = 0, 'not fired twice');
select public.app_schedule_upsert('e7e70000-0000-4000-8000-00000000000e', 'e7000000-0000-4000-8000-000000000022', 'u3',
  '{"kind":"daily_briefing","local_time":"08:00","timezone":"Europe/Berlin","weekdays":[1,2,3,4,5,6,7],"enabled":false}');
select pg_temp.ok((select count(*) = 0 from public.agent_tasks where user_id = 'e7e70000-0000-4000-8000-00000000000e'
                   and type = 'schedule.run' and state in ('pending', 'running')),
                  'disabling a schedule cancels its queued briefing');
update public.schedules set enabled = true where user_id = 'e7e70000-0000-4000-8000-00000000000e';
insert into public.ai_settings (user_id, kill_autonomous) values ('e7e70000-0000-4000-8000-00000000000e', true);
update public.schedules set next_run_at = now() - interval '1 minute' where user_id = 'e7e70000-0000-4000-8000-00000000000e';
select pg_temp.ok(public.app_fire_due_schedules(10) = 0, 'kill switch skips the run');
select pg_temp.ok((select next_run_at > now() from public.schedules
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e'), 'skipped schedule still advances');
update public.ai_settings set kill_autonomous = false where user_id = 'e7e70000-0000-4000-8000-00000000000e';

-- ------------------------------------------------ integrations and OAuth state
select public.app_oauth_state_create('e7e70000-0000-4000-8000-00000000000e', 'google_calendar', repeat('s', 43),
  repeat('v', 64), '/integrations');
select pg_temp.ok(public.app_oauth_state_take('f7f70000-0000-4000-8000-00000000000f', repeat('s', 43)) is null,
  'another user cannot take the state');
select pg_temp.ok(public.app_oauth_state_take('e7e70000-0000-4000-8000-00000000000e', repeat('s', 43)) is null,
  'state is single use even after a failed take');
select public.app_oauth_state_create('e7e70000-0000-4000-8000-00000000000e', 'google_calendar', repeat('t', 43),
  repeat('v', 64), null);
select pg_temp.ok((public.app_oauth_state_take('e7e70000-0000-4000-8000-00000000000e', repeat('t', 43))
                   ->> 'code_verifier') = repeat('v', 64), 'owner takes the verifier');
select public.app_integration_save('e7e70000-0000-4000-8000-00000000000e',
  '{"provider":"google_calendar","scopes":["https://www.googleapis.com/auth/calendar.events.readonly"],"account_hint":"m…@example.test"}',
  '{"key_id":"k1","wrapped_key":"w","nonce":"n","ciphertext":"c","access_expires_at":"2026-12-20T12:00:00Z"}');
select pg_temp.ok((public.app_integration_credential('e7e70000-0000-4000-8000-00000000000e', 'google_calendar')
                   ->> 'ciphertext') = 'c', 'worker gets the sealed tokens');
select pg_temp.ok(public.app_integration_credential('f7f70000-0000-4000-8000-00000000000f', 'google_calendar') is null,
                  'N has no calendar tokens');

-- ------------------------------------------------ worker tools inside a leased task
insert into public.agent_tasks (id, user_id, pet_id, type, state, lease_owner, lease_expires_at)
  values ('e7000000-0000-4000-8000-0000000000b1', 'e7e70000-0000-4000-8000-00000000000e',
          'e7e7aaaa-0000-4000-8000-00000000000e', 'chat.reply', 'running', 'w1', now() + interval '1 minute');
select pg_temp.ok((public.app_skill_context('e7000000-0000-4000-8000-0000000000b1', 'w1') -> 'integrations')
                  = '["google_calendar"]', 'skill context lists connected integrations');
select pg_temp.expect_error($$select public.app_skill_context('e7000000-0000-4000-8000-0000000000b1', 'w2')$$, 'P0410',
  'skill context needs the lease');
create temp table tool_args as
  select jsonb_build_object('text', 'Anrufen', 'due_at', now() + interval '2 hours', 'recurrence', 'none',
                            'timezone', 'Europe/Berlin') as a;
select pg_temp.ok((public.app_tool_reminder('e7000000-0000-4000-8000-0000000000b1', 'w1', 'create',
  (select a from tool_args)) -> 'reminder' ->> 'source') = 'agent', 'agent creates a reminder');
-- The task runs again after a worker crash: the same call returns the first result.
select pg_temp.ok((public.app_tool_reminder('e7000000-0000-4000-8000-0000000000b1', 'w1', 'create',
  (select a from tool_args)) ->> 'replayed')::boolean, 'repeated tool call is replayed');
select pg_temp.ok((select count(*) = 1 from public.reminders where task_id = 'e7000000-0000-4000-8000-0000000000b1'),
                  'replayed tool call creates no second reminder');
select pg_temp.ok(public.app_request_tool_approval('e7000000-0000-4000-8000-0000000000b1', 'w1', 'reminder.create',
  '{"text":"x"}', 'Erinnerung anlegen') is not null, 'tool approval requested');
select pg_temp.ok(public.app_request_tool_approval('e7000000-0000-4000-8000-0000000000b1', 'w1', 'reminder.create',
  '{"text":"x"}', 'Erinnerung anlegen') = (select id from public.agent_tasks
    where type = 'tool.execute' and payload ->> 'parentTaskId' = 'e7000000-0000-4000-8000-0000000000b1'),
  'repeated approval request returns the first one');
select pg_temp.ok(not (public.app_skill_context('e7000000-0000-4000-8000-0000000000b1', 'w1')
                       ->> 'autonomous_killed')::boolean, 'autonomous work not stopped');
select pg_temp.ok((select count(*) = 1 from public.agent_approvals a join public.agent_tasks t on t.id = a.task_id
                   where a.user_id = 'e7e70000-0000-4000-8000-00000000000e' and a.action = 'reminder.create'
                     and t.type = 'tool.execute' and t.state = 'waiting_for_approval'), 'approval waits on a tool.execute task');
select public.app_tool_audit('e7000000-0000-4000-8000-0000000000b1', 'w1', 'calendar_reader.list_events',
  '{"decision":"allow","outcome":"ok"}');
select public.app_complete_task('e7000000-0000-4000-8000-0000000000b1', 'w1', '{}',
  '{"kind":"briefing","content":"Guten Morgen","ai_generated":false}', null, null, null);
select pg_temp.ok((select not ai_generated from public.chat_messages where task_id = 'e7000000-0000-4000-8000-0000000000b1'),
                  'template replies are not marked AI generated');

-- ------------------------------------------------ system kill switch reaches briefings
select public.app_set_system_kill_switch('autonomous', true, 'test');
select pg_temp.ok((select count(*) = 0 from public.agent_tasks where type = 'schedule.run'
                   and state in ('pending', 'running')), 'system autonomous kill cancels queued briefings');
insert into public.agent_tasks (id, user_id, pet_id, type, state, lease_owner, lease_expires_at)
  values ('e7000000-0000-4000-8000-0000000000b2', 'e7e70000-0000-4000-8000-00000000000e',
          'e7e7aaaa-0000-4000-8000-00000000000e', 'chat.reply', 'running', 'w1', now() + interval '1 minute');
select pg_temp.ok((public.app_skill_context('e7000000-0000-4000-8000-0000000000b2', 'w1')
                   ->> 'autonomous_killed')::boolean, 'skill context reports the system kill');
update public.agent_tasks set state = 'completed', lease_owner = null where id = 'e7000000-0000-4000-8000-0000000000b2';
select public.app_set_system_kill_switch('autonomous', false, 'test');
-- The user's own autonomous switch stops their briefings too.
insert into public.agent_tasks (id, user_id, pet_id, type, state, lease_owner, lease_expires_at)
  values ('e7000000-0000-4000-8000-0000000000b3', 'e7e70000-0000-4000-8000-00000000000e',
          'e7e7aaaa-0000-4000-8000-00000000000e', 'schedule.run', 'running', 'w1', now() + interval '1 minute');
insert into public.ai_settings (user_id, kill_autonomous) values ('e7e70000-0000-4000-8000-00000000000e', true)
  on conflict (user_id) do update set kill_autonomous = true;
select pg_temp.ok((select state = 'cancelled' and lease_owner is null from public.agent_tasks
                   where id = 'e7000000-0000-4000-8000-0000000000b3'), 'user autonomous kill cancels a running briefing');
update public.ai_settings set kill_autonomous = false where user_id = 'e7e70000-0000-4000-8000-00000000000e';

-- ------------------------------------------------ RLS: read-only and per user
select pg_temp.as_user('f7f70000-0000-4000-8000-00000000000f');
select pg_temp.ok((select count(*) = 0 from public.installed_skills), 'N sees no skills of M');
select pg_temp.ok((select count(*) = 1 from public.reminders), 'N sees only own reminder');
select pg_temp.ok((select count(*) = 0 from public.schedules), 'N sees no schedules of M');
select pg_temp.ok((select count(*) = 0 from public.integrations), 'N sees no integrations of M');
reset role;
select pg_temp.as_user('e7e70000-0000-4000-8000-00000000000e');
select pg_temp.ok((select count(*) = 1 from public.integrations), 'M sees own integration');
select pg_temp.expect_error($$select * from public.integration_credentials$$, '42501', 'no client access to tokens');
select pg_temp.expect_error($$select * from public.oauth_states$$, '42501', 'no client access to OAuth states');
select pg_temp.expect_error($$update public.reminders set text = 'x'$$, '42501', 'clients cannot write reminders');
select pg_temp.expect_error($$insert into public.installed_skills (user_id, skill_id, version)
  values ('e7e70000-0000-4000-8000-00000000000e', 'mail_guardian', '1.0.0')$$, '42501', 'clients cannot install skills');
select pg_temp.expect_error($$select public.app_reminder_create('e7e70000-0000-4000-8000-00000000000e',
  gen_random_uuid(), 'x', '{}'::jsonb)$$, '42501', 'clients cannot call reminder commands');
select pg_temp.expect_error($$select public.app_integration_credential('e7e70000-0000-4000-8000-00000000000e',
  'google_calendar')$$, '42501', 'clients cannot read sealed tokens');
reset role;

-- ------------------------------------------------ disconnect and deletion
select public.app_integration_remove('e7e70000-0000-4000-8000-00000000000e', 'google_calendar');
select pg_temp.ok((select count(*) = 0 from public.integration_credentials
                   where user_id = 'e7e70000-0000-4000-8000-00000000000e'), 'disconnect deletes tokens');
select pg_temp.ok(public.app_integration_credential('e7e70000-0000-4000-8000-00000000000e', 'google_calendar') is null,
                  'revoked integration yields no tokens');
delete from auth.users where id = 'e7e70000-0000-4000-8000-00000000000e';
select pg_temp.ok((select (select count(*) from public.installed_skills where user_id = 'e7e70000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.reminders where user_id = 'e7e70000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.schedules where user_id = 'e7e70000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.integrations where user_id = 'e7e70000-0000-4000-8000-00000000000e')
                        + (select count(*) from public.oauth_states where user_id = 'e7e70000-0000-4000-8000-00000000000e')
                   = 0), 'deletion cascades to every phase 7 table');
select pg_temp.ok((select count(*) = 1 from public.reminders where user_id = 'f7f70000-0000-4000-8000-00000000000f'),
                  'N keeps own data');

do $$ begin raise notice 'ALL PHASE 7 TESTS PASSED'; end $$;
