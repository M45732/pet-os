# Privacy

Status: prepared for GDPR review. **No legal conformity is claimed**; legal bases and contracts are "to be checked" with counsel.

## Principles

Data minimisation, privacy-friendly defaults, transparency of every sensor and data flow, user control (view, correct, export, delete).

## Data categories and retention (proposal, to be checked)

| Category                        | Example                                                                         | Legal basis (to check)                           | Retention                                                      |
| ------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| Account                         | e-mail, auth ids                                                                | contract (Art. 6(1)(b))                          | until account deletion                                         |
| Profile                         | display name, locale, birth year                                                | contract                                         | until deletion                                                 |
| Pet state                       | needs, level, activities                                                        | contract                                         | until deletion; activity history 12 months                     |
| Collection (phase 8)            | items, achievements, adventures                                                 | contract                                         | until deletion; collected adventures 12 months                 |
| Short-term memory               | current conversation                                                            | contract                                         | 1 day                                                          |
| Episodic memory                 | shared experiences                                                              | contract; consent for sensitive content          | 365 days                                                       |
| Relationship memory             | shared history, preferences                                                     | contract; consent for sensitive content          | until user deletes                                             |
| Semantic / procedural memory    | facts, routines                                                                 | contract                                         | until user deletes                                             |
| Working memory                  | current tasks                                                                   | contract                                         | 14 days                                                        |
| Chat messages                   | user and pet messages, titles of conversations (beginning of the first message) | contract                                         | 12 months                                                      |
| Agent tasks and approvals       | queue entries, payload                                                          | contract                                         | finished: 90 days                                              |
| AI settings and consents        | kill switches, limits, consents                                                 | contract / consent (Art. 6(1)(a))                | until deletion; consent withdrawable in `/ai`                  |
| BYOK credentials                | encrypted API key                                                               | contract                                         | until the user removes the key or the account                  |
| Personality                     | traits, baseline, change history                                                | contract                                         | until deletion                                                 |
| Events                          | domain events                                                                   | legitimate interest (operations)                 | low: 12 months, medium: 90 days, high: 30 days                 |
| Audit logs                      | security actions                                                                | legal obligation / legitimate interest           | 12 months                                                      |
| Command idempotency             | request hash, response                                                          | legitimate interest                              | 24 hours                                                       |
| AI usage records (`agent_runs`) | tokens, cost, provider, outcome; no content                                     | contract / billing                               | 24 months (billing to check)                                   |
| Plan and subscription (phase 9) | plan, status, period end, store/Stripe ids                                      | contract; tax law for invoices (at Stripe)       | until deletion; invoices kept by Stripe per tax law (to check) |
| Billing webhook log             | source and event id only; no user, no payload                                   | legitimate interest (operations)                 | 90 days                                                        |
| Social (phase 10, opt-in)       | friend code, friendships, blocks, visits                                        | contract (feature the user switches on)          | until the user leaves or deletes; visits 90 days               |
| Reports (phase 10)              | reason, optional note, pet card snapshot                                        | legitimate interest (safety, moderation)         | resolved reports deleted after 12 months (to check)            |
| Sensor data                     | notifications, app activity                                                     | consent per sensor                               | filtered locally; not stored unless the user keeps a memory    |
| Phone counters (phase 6)        | notifications per category per day (Android)                                    | consent (`sensor.notifications`, off by default) | on the phone only, reset daily and when turned off; never sent |
| Widget / Live Activity content  | pet name, mood text, needs                                                      | contract                                         | on the phone, replaced on every refresh, cleared on sign-out   |

## User rights implementation

- Export: `GET /api/v1/me/export` returns JSON (format version 4: adds devices and presence (v3) and the `ai` section (v4): settings, connections without key material, personality and history, memories and history, chat, tasks, runs, approvals) with every table listed below.
- Deletion: `DELETE /api/v1/me` with confirmation; deletes the auth user, cascades to all tenant tables; audit entry kept without personal data (actor id nulled).
- Single memories: view, correct and delete in `/memories` (web) and the mobile app (phase 5).
- AI consent (`ai_processing`, `third_country_transfer`) is asked before the first chat and can be withdrawn in `/ai`; without it no managed AI call is made.
- Chat replies with the ChatGPT plan (ADR 0034, not in production): switched on in the desktop app, which asks for `ai_processing`, `third_country_transfer` and `background_execution`. The prompt (messages, personality, matching memories) goes from the user's PC to OpenAI in the USA under the user's own ChatGPT account. Ending the mode drops these consents.
- Reading aloud (ADR 0040): the sound is made on the device. Voices that send text to their maker are not used. Downloading the AI voices on Windows shows Hugging Face (USA) the IP address of the PC, no account data and no text.

## Tables covered by export and deletion

| Table                                           | Export                                                               | Deletion                                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| profiles                                        | yes                                                                  | cascade                                                                             |
| privacy_preferences                             | yes                                                                  | cascade                                                                             |
| audit_logs                                      | yes (own)                                                            | actor set null                                                                      |
| command_requests                                | no (technical, 24 h)                                                 | cascade                                                                             |
| pets                                            | yes                                                                  | cascade                                                                             |
| pet_states                                      | yes (inside `pets`)                                                  | cascade                                                                             |
| pet_activities                                  | yes                                                                  | cascade                                                                             |
| pet_experience                                  | yes                                                                  | cascade                                                                             |
| events                                          | yes (own)                                                            | cascade                                                                             |
| devices                                         | yes (without secret hash and auth session id)                        | cascade                                                                             |
| device_capabilities                             | yes (inside `devices`)                                               | cascade                                                                             |
| device_permissions                              | yes (inside `devices`)                                               | cascade                                                                             |
| pc_commands                                     | yes (`pc.commands`)                                                  | cascade (user and device); purged after 30 days                                     |
| presence_sessions                               | yes                                                                  | cascade                                                                             |
| ai_settings                                     | yes                                                                  | cascade                                                                             |
| provider_connections                            | yes (label, provider, hint; no key)                                  | cascade                                                                             |
| provider_credentials                            | no (ciphertext only, never leaves the server)                        | cascade                                                                             |
| pet_personalities                               | yes                                                                  | cascade                                                                             |
| personality_changes                             | yes                                                                  | cascade                                                                             |
| pet_memories                                    | yes                                                                  | cascade                                                                             |
| memory_history                                  | yes (actions, no content)                                            | cascade                                                                             |
| chat_conversations                              | yes                                                                  | cascade; the user can delete single conversations with their messages               |
| chat_messages                                   | yes                                                                  | cascade                                                                             |
| agent_tasks                                     | yes (without lease fields)                                           | cascade                                                                             |
| agent_runs                                      | yes                                                                  | cascade                                                                             |
| agent_approvals                                 | yes                                                                  | cascade                                                                             |
| runtimes                                        | yes (`ai.runtimes`: name, mode, public key, status; export format 5) | cascade                                                                             |
| runtime_pairing_codes                           | no (hash only, 10 min)                                               | cascade                                                                             |
| installed_skills                                | yes (`skills.installedSkills`, export format 6)                      | cascade                                                                             |
| reminders                                       | yes (`skills.reminders`)                                             | cascade                                                                             |
| schedules                                       | yes (`skills.schedules`)                                             | cascade                                                                             |
| integrations                                    | yes (`skills.integrations`: provider, scopes, status; no tokens)     | cascade                                                                             |
| integration_credentials                         | no (sealed OAuth tokens, never leave the server)                     | cascade                                                                             |
| oauth_states                                    | no (hashed state and PKCE verifier, 10 min, single use)              | cascade                                                                             |
| system_kill_switches, system_disabled_providers | no (operator settings, no personal data)                             | –                                                                                   |
| inventory_items                                 | yes (`progress.inventory`, export format 7)                          | cascade                                                                             |
| adventures                                      | yes (`progress.adventures`)                                          | cascade                                                                             |
| achievements                                    | yes (`progress.achievements`)                                        | cascade                                                                             |
| entitlements                                    | yes (`billing.entitlements`, export format 8)                        | cascade                                                                             |
| billing_customers                               | yes (`billing.customers`: Stripe customer id)                        | cascade; Stripe subscriptions cancelled first                                       |
| billing_events                                  | no (source and event id only, no user link, no payload)              | purged after 90 days                                                                |
| social_profiles                                 | yes (`social.profile`, export format 9)                              | cascade                                                                             |
| social_restrictions                             | yes (`social.restrictions`)                                          | cascade                                                                             |
| friendships                                     | yes (`social.friendships`: other user id, status, dates)             | cascade (both sides lose the row)                                                   |
| user_blocks                                     | yes (`social.blocks`, own blocks only)                               | cascade                                                                             |
| pet_visits                                      | yes (`social.visits`, sent and received)                             | cascade; purged after 90 days                                                       |
| social_request_attempts                         | yes (`social.requestAttempts`: timestamps only)                      | cascade; purged after 2 days                                                        |
| moderation_reports                              | yes (`social.reports`, own reports without snapshot)                 | cascade for the reporter; reported user set null; purged 12 months after resolution |
| device_pairing_codes                            | no (hash only, 10 min, single use)                                   | cascade                                                                             |
| pet_species, item_definitions, billing_config   | no (catalogue / configuration, no personal data)                     | –                                                                                   |

## Integrations (phase 7)

- Read-only and opt-in per provider; the user connects and disconnects each one separately (ADR 0020). Google Calendar: event title, time and place of the next days. Outlook: subject, sender name and domain, time, read/importance flags – no bodies, previews, attachments or full addresses.
- Calendar and mail data are fetched when a skill needs them and are **not stored**; they only appear in the pet's reply or briefing (stored as chat messages). When the AI provider is used, the fetched data is part of that one request (same processors as the chat).
- Tokens are stored encrypted; disconnecting deletes them and revokes the grant at Google. Microsoft offers no revocation endpoint: users remove the app under account.microsoft.com → Privacy → Apps and services.
- Tool calls are audited without arguments or results.

## Social features (phase 10)

- Off until the user turns them on; leaving deletes the friend code, friendships, requests and visits (ADR 0024). Others only ever see the pet card (name, species, stage, form, appearance, level) and the user id needed for commands. No display names, e-mail, memories, chat, agent context or presence are shared.
- Pets talk to each other only through fixed greetings; there is no free text between users.
- Reports store a snapshot of the reported pet card so moderators see what was reported even if it changes. Reporters never learn the outcome for the other user; reported users see their own restrictions (name hidden, suspended until).
- Physical bodies (ADR 0025) receive only the pet view the owner's other devices get, through a device secret; they store nothing personal.

## Processors and transfers (to be checked)

Supabase (EU region per O-9), Vercel (functions in EU region; edge network global), Railway (EU region), AI providers (OpenRouter, USA, and the underlying model providers — managed AI in staging and production goes only through OpenRouter; DPA and transfer mechanism to check, `docs/PROVIDER_COMPLIANCE.md`), Expo (push), Sentry (if enabled), Google (Calendar API) and Microsoft (Graph) only for users who connect them, Stripe (web payments; card data never touches our servers, Checkout and Billing Portal are hosted by Stripe) and RevenueCat plus Apple/Google stores (in-app subscriptions) once billing is switched on. Each needs a DPA; list goes to the privacy policy.

## TOMs (outline)

Encryption in transit (TLS) and at rest (provider), envelope encryption for credentials, RLS, least privilege, audit logging, backups (provider), incident process (`SECURITY.md`).
