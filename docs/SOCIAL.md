# Social features (phase 10)

ADR 0024. Opt-in friends for pets: friend codes, visits, play dates, gifts, block, report. No search, no free text between users, no rewards that need friends.

## What friends see

Only the pet card: name (unless hidden by moderation), species, stage, adult form, worn items, level. Never XP, needs, memories, chat, personality, devices, presence or anything the agent knows.

## Rules

| Rule        | Value                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| Friend code | 8 characters, alphabet without 0/O/1/I, rotatable                                                         |
| Requests    | 20 per user and day, at most 50 pending, 200 friends                                                      |
| Visits      | 30 per user and day; greeting from a preset list; optional gift (owned, not worn, friend does not own it) |
| Play date   | both pets +15 XP; once per pair and UTC day; the visiting pet must be awake and at home                   |
| Leaving     | deletes friendships, requests, visit history; keeps blocks, reports and moderation state                  |
| Retention   | visits 90 days; resolved reports 12 months (`app_purge_social`, run by the worker)                        |

## Moderation (operator)

Reports wait in `moderation_reports` (no client access to the snapshot or the reported id). Three open name reports from different friends (accepted at report time) hide the name automatically until a person decides; reports from people with only a request still reach the reviewer.

```sql
-- open reports, oldest first
select public.app_moderation_queue(50);
-- decide: dismiss | hide_name | suspend (days 1..365) | clear
select public.app_moderation_resolve('<report id>', 'suspend', 7);
-- pause every social write (reads, blocks and reports keep working)
select public.app_set_system_kill_switch('social', true, 'abuse incident');  -- upsert + audit
```

A decision resolves every open report against the same person and is written to the audit log. Suspended people keep their friends but cannot send requests, visit or turn friends on again until the suspension ends; their pending requests are removed.

## Not built (owner decisions)

- Free-text messages between users, shared world (plazas, community events), trading for value, a cosmetics marketplace with money, third-party skills. See `docs/PROGRESS.md`.
