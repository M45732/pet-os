# ADR 0024: Social engine – friends by code, visits, play dates, gifts, moderation

Status: Accepted (phase 10)

Date: 2026-12-20

## Context

Plan 21 asks for a shared world with friends, visits, shared activities, item exchange and a cosmetics marketplace, under four rules: social features are voluntary; private memories, messages, user data and agent context never cross between users; pet-to-pet communication uses an explicitly released social context; moderation and abuse protection come first. Plan 20 forbids pay-to-win and pressure mechanics, plan 25 forbids guilt, fear of missing out and streaks. O-6: 16+, no features for children.

## Decision

1. **Opt-in.** A `social_profiles` row exists only while the user has turned friends on. Without it nothing about the user is visible and nobody can find them. Turning it off deletes friendships, requests and visit history; blocks and reports stay (they protect the user).
2. **Friends by code, no search.** Each profile has an 8-character friend code (32-symbol alphabet, rotatable). There is no directory, no search by name or e-mail and no suggestions. Requests need the code; codes of people who blocked you (or whom you blocked), your own code and suspended people answer the same `code_not_found`. 20 request attempts per day limit guessing (32^8 codes); every attempt counts, found or not, in `social_request_attempts` (kept 2 days), so withdrawn requests and leaving social do not reset the cap.
3. **The released social context is the pet card**: name, species, stage, adult form, worn items, level. Nothing else crosses: no XP, needs, memories, chat, personality, devices or agent data. Friends never read each other's rows; `app_social_overview` (service role) builds the cards. RLS lets a user read only own rows.
4. **Pets greet with presets only** (wave, hug, dance, snack, song). No free-text messages between users: they would need content moderation and the plan's crisis and minors rules for user-to-user chat, which is an owner decision.
5. **Shared activities without pressure.** A visit is a greeting card. A play date gives both pets 15 XP, once per pair and UTC day (an anti-farming cap, not a streak: nothing is lost by skipping). The cap reads the XP ledger (`pet_experience.partner_id`, cleared after 2 days), not the visits, so leaving social and coming back does not reset it. No social-only rewards: every item can be earned alone, so friends are never required.
6. **Gifts instead of a marketplace.** A visiting pet can bring an owned, not worn item the friend does not have yet; it moves to the friend's inventory (`source = 'gift'`). No money, no trading for value, no random draws.
7. **Moderation**: block (ends the friendship, hides the person), report with reason and optional note (snapshot of the pet name for the reviewer, not visible to the reporter's client), automatic name hiding after 3 open name reports from different accepted friends (strangers with a pending request do not count), operator decisions through `app_moderation_queue` / `app_moderation_resolve` (dismiss, hide name, suspend 1–365 days, clear), operator pause via the `social` kill switch. Blocking and reporting only work for people you are related to (friend, request, visit), so user ids cannot be probed.
8. **Writes are commands** through `app_social_command` with idempotency keys (ADR 0010); one endpoint `POST /api/v1/social` with the command type in the body.

## Alternatives

- Username search or contact upload: easier to find friends, but makes every user discoverable and needs contact-data processing. Rejected for privacy by default.
- Free-text pet-to-pet chat through the AI: would put one user's words into another user's agent context (plan 21 forbids) and needs moderation of user content.
- A trading marketplace with prices: needs a currency and invites real-money trade outside the app; out of scope until the owner decides (see PROGRESS "Decisions needed").

## Consequences

- New tables `social_profiles`, `social_restrictions`, `friendships`, `user_blocks`, `pet_visits`, `moderation_reports`; export format 9 adds `social`.
- Moderation needs a person: reports wait in a queue until the operator acts (docs/SOCIAL.md).
- A shared virtual world (plazas, community events) can build on the same cards and opt-in later.
