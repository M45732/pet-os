# Privacy

Status: prepared for GDPR review. **No legal conformity is claimed**; legal bases and contracts are "to be checked" with counsel.

## Principles

Data minimisation, privacy-friendly defaults, transparency of every sensor and data flow, user control (view, correct, export, delete).

## Data categories and retention (proposal, to be checked)

| Category                       | Example                          | Legal basis (to check)                 | Retention                                                   |
| ------------------------------ | -------------------------------- | -------------------------------------- | ----------------------------------------------------------- |
| Account                        | e-mail, auth ids                 | contract (Art. 6(1)(b))                | until account deletion                                      |
| Profile                        | display name, locale, birth year | contract                               | until deletion                                              |
| Pet state                      | needs, level, activities         | contract                               | until deletion; activity history 12 months                  |
| Short-term memory              | current conversation             | contract                               | session, max 24 h                                           |
| Episodic / relationship memory | shared experiences               | consent for sensitive content          | until user deletes; review prompt yearly                    |
| Semantic / procedural memory   | facts, routines                  | contract                               | until user deletes                                          |
| Working memory                 | current tasks                    | contract                               | until task end + 30 days                                    |
| Events                         | domain events                    | legitimate interest (operations)       | low: 12 months, medium: 90 days, high: 30 days              |
| Audit logs                     | security actions                 | legal obligation / legitimate interest | 12 months                                                   |
| Command idempotency            | request hash, response           | legitimate interest                    | 24 hours                                                    |
| AI usage records               | tokens, cost                     | contract / billing                     | 24 months (billing to check)                                |
| Sensor data                    | notifications, app activity      | consent per sensor                     | filtered locally; not stored unless the user keeps a memory |

## User rights implementation

- Export: `GET /api/v1/me/export` returns JSON (format version 3: adds devices and presence) with every table listed below.
- Deletion: `DELETE /api/v1/me` with confirmation; deletes the auth user, cascades to all tenant tables; audit entry kept without personal data (actor id nulled).
- Single memories: delete and correct (phase 5).

## Tables covered by export and deletion

| Table               | Export                                        | Deletion       |
| ------------------- | --------------------------------------------- | -------------- |
| profiles            | yes                                           | cascade        |
| privacy_preferences | yes                                           | cascade        |
| audit_logs          | yes (own)                                     | actor set null |
| command_requests    | no (technical, 24 h)                          | cascade        |
| pets                | yes                                           | cascade        |
| pet_states          | yes (inside `pets`)                           | cascade        |
| pet_activities      | yes                                           | cascade        |
| pet_experience      | yes                                           | cascade        |
| events              | yes (own)                                     | cascade        |
| devices             | yes (without secret hash and auth session id) | cascade        |
| device_capabilities | yes (inside `devices`)                        | cascade        |
| device_permissions  | yes (inside `devices`)                        | cascade        |
| presence_sessions   | yes                                           | cascade        |
| pet_species         | no (catalogue, no personal data)              | –              |

## Processors and transfers (to be checked)

Supabase (EU region per O-9), Vercel (functions in EU region; edge network global), Railway (EU region), AI providers (OpenRouter and underlying model providers, possibly US — transfer mechanism to check), Expo (push), Sentry (if enabled). Each needs a DPA; list goes to the privacy policy.

## TOMs (outline)

Encryption in transit (TLS) and at rest (provider), envelope encryption for credentials, RLS, least privilege, audit logging, backups (provider), incident process (`SECURITY.md`).
