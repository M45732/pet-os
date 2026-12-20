# Phase 10 – Social Ecosystem

Plan 30 lists friends, visits, shared activities, a virtual world, community, moderation, a marketplace, a developer SDK, more devices and physical pet bodies. Plan 21 sets the rules: voluntary, nothing private crosses between users, pet-to-pet contact only through a released social context, moderation first. This phase builds the safe core (ADR 0024, ADR 0025); the parts that need owner decisions are listed at the end.

## P10-01 Opt-in and friend codes

- **Goal:** users decide whether they take part at all.
- **Description:** `social.enable` creates a profile with an 8-character friend code (no 0/O/1/I), `social.rotate_code` replaces it, `social.disable` deletes code, friendships, requests and visits. No search by name or e-mail.
- **Acceptance:** without opt-in nobody can find or contact the user; codes are unguessable enough for the limits below (32^8).
- **Tests:** `supabase/tests/97_phase10_social.sql`, `packages/protocol/src/protocol.test.ts`.
- **Status:** done.

## P10-02 Friends

- **Goal:** add, accept, decline, remove friends.
- **Description:** one `friendships` row per pair; crossing requests become a friendship; limits 200 friends, 20 requests per day, 50 pending outgoing.
- **Tests:** SQL test, `social-handlers.test.ts`, `social-handlers.pg.test.ts`.
- **Status:** done.

## P10-03 Visits, play dates and gifts

- **Goal:** pets meet without sharing anything private.
- **Description:** `pet.visit` with a fixed greeting (wave, hug, dance, snack, song); `play` gives both pets 15 XP once per friend and day; an owned, unequipped item can be given as a gift. Others only see the pet card. No free text.
- **Acceptance:** no streaks or penalties for not visiting; gifts only of earned items, never bought ones (there are none); visits kept 90 days.
- **Status:** done (web: all actions; mobile: visit and play, no gifts yet).

## P10-04 Blocking, reports and moderation

- **Goal:** abuse protection before growth.
- **Description:** block ends the friendship and hides both sides; reports with reason and optional note keep a pet card snapshot; operator functions `app_moderation_queue` and `app_moderation_resolve` (dismiss, hide name, suspend for days, clear); three name reports hide the name until reviewed; kill switch scope `social`.
- **Acceptance:** reporters do not learn the outcome; suspended users cannot use social features; no client can read reports of others.
- **Status:** done in SQL and API; there is no operator UI yet (SQL only).

## P10-05 Physical bodies and device SDK

- **Goal:** a shelf display or plush shows the pet without holding the user's session.
- **Description:** platform `embedded`; the signed-in user creates a one-time pairing code (10 min); the device pairs with its own secret and then sends heartbeats and reads the pet with the device token only. `packages/device-sdk` (`createBodyClient`, `runBody`) and the simulator `pet-body-sim`.
- **Tests:** `body-handlers.test.ts`, `social-handlers.pg.test.ts` (pair → heartbeat → pet), `device-sdk.test.ts`, SQL test.
- **Status:** done in software; not tried on real hardware.

## P10-06 Export, deletion, privacy

- **Description:** export format 9 adds `social`; all new tables cascade on account deletion; `docs/PRIVACY.md`, `docs/SOCIAL.md`, `docs/PHYSICAL_BODIES.md`.
- **Status:** done.

## Not built (needs owner decisions)

- Virtual world and community events, free-text messages between users, a marketplace with money or trading between strangers, third-party skills from a marketplace, moderation staffing and an operator UI. See `docs/PROGRESS.md` → Decisions needed.
