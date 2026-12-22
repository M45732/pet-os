# Store readiness (phase 9)

Status of what the App Store and Google Play ask for. Nothing has been submitted; store accounts, signing and submission are owner tasks (paid Apple membership, Play Console).

| Item                                     | State          | Notes                                                                                                                                  |
| ---------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle ids                               | set            | `dev.petagent.app`, widgets `dev.petagent.app.widgets` (`apps/mobile/app.json`); final ids depend on the product name (owner decision) |
| Age rating                               | proposal       | 16+ (O-6), no romantic or sexual content (plan 25); answer the questionnaires accordingly ("AI chat: yes, user generated content: no") |
| Privacy labels / Data safety             | proposal below | must match `docs/PRIVACY.md` and the processors list                                                                                   |
| Account deletion in the app              | done           | Account screen; also on the web (`/account`) as Google requires a web link                                                             |
| Data export                              | done           | Account screen and web                                                                                                                 |
| AI disclosure                            | done           | chat shows that the pet is an AI (plan 25, tested in `packages/core`)                                                                  |
| Crisis path                              | done           | tested; texts need legal review                                                                                                        |
| In-app purchases                         | not built      | RevenueCat SDK, products and paywall need the store and RevenueCat accounts (ADR 0023)                                                 |
| External purchase links                  | none           | the app does not link to web checkout; region-specific rules (EU DMA, US) to be checked by the owner before adding one                 |
| Notification listener, overlay (Android) | declared       | Play Console declarations for special-use foreground service and notification access needed (`docs/MOBILE_CAPABILITIES.md`)            |
| Screenshots, descriptions                | not done       | need final name and art direction                                                                                                      |
| Encryption export compliance             | to answer      | uses only standard HTTPS/TLS and platform crypto                                                                                       |

## Data collected (proposal for privacy labels)

| Data                                              | Purpose                          | Linked to user  | Optional                 |
| ------------------------------------------------- | -------------------------------- | --------------- | ------------------------ |
| E-mail address                                    | account                          | yes             | no                       |
| Display name, birth year                          | profile, age gate                | yes             | name optional            |
| Chat messages, memories                           | app functionality (AI companion) | yes             | AI features need consent |
| Device info (platform, app version, capabilities) | presence across devices          | yes             | no                       |
| Notification counts per category (Android)        | pet behaviour                    | stays on device | yes, off by default      |
| Purchase history (plan, status)                   | subscriptions                    | yes             | only when buying         |

No advertising, no tracking across apps, no data sale.
