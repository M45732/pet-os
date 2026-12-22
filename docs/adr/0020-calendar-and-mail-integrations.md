# ADR 0020: Google Calendar (read-only) and Outlook mail metadata as the two MVP integrations

Status: Accepted (phase 7); provider app registrations are an owner task

## Context

Plan 23 allows at most two external integrations in the MVP extension, preferably calendar and e-mail with minimal read permissions, via official OAuth, with encrypted credentials, refresh, revocation and expiry, each enabled and removed separately. It asks to check the Google OAuth verification effort for sensitive scopes early.

Checked on 2026-12-19 (Google and Microsoft documentation):

- Google Calendar `https://www.googleapis.com/auth/calendar.events.readonly` is a **sensitive** scope: the app needs Google's OAuth verification (brand, privacy policy, demo video) before it can be used by more than 100 test users, but no security assessment.
- Gmail `gmail.metadata` and `gmail.readonly` are **restricted** scopes: besides verification they need an annual third-party security assessment (CASA) when data is stored or transmitted on servers. That is a cost and process decision for the owner.
- Microsoft Graph `Mail.ReadBasic` (delegated) reads message properties without body, preview or attachments and needs no admin consent; personal Microsoft accounts and work accounts work through the `common` endpoint. Publisher verification is recommended, not required.

## Decision

1. **Calendar: Google Calendar, read-only** (`calendar.events.readonly`), primary calendar, events from now up to 7 days; only title, start, end, all-day flag and location are requested (`fields=`) and shown.
2. **E-mail: Outlook via Microsoft Graph `Mail.ReadBasic`** (plus `offline_access`): subject, sender name and domain, time, read and importance flags of inbox messages. No bodies, previews or full addresses. Gmail follows once the owner decides on the restricted-scope verification.
3. **OAuth 2.0 authorisation code flow with PKCE (S256)** started by the API; `state` is random, stored only as SHA-256 hash in `oauth_states` (10 minutes, single use, bound to the user), the PKCE verifier stays on the server. The callback requires the same signed-in user and checks that the required scopes were granted.
4. **Tokens** (access + refresh) are sealed together with the credentials KEK (envelope encryption, ADR 0008) in `integration_credentials`, bound to user and provider by the AAD. No client grants on that table. Access tokens are refreshed a minute before expiry and re-sealed; `invalid_grant` or a 401 deletes the tokens and marks the integration as needing reconnection. Disconnecting revokes at Google (best effort) and deletes the tokens; Microsoft has no revocation endpoint, so the grant is removed in the user's account settings (documented in the UI text and PRIVACY).
5. **Providers are only offered when configured** (`GOOGLE_OAUTH_CLIENT_ID/SECRET`, `MICROSOFT_OAUTH_CLIENT_ID/SECRET`, `APP_URL`) and the KEK exists.
6. **Skills gate use**: Calendar Reader and Mail Guardian are opt-in, need their permission and the connected integration; the daily briefing only uses them under the same conditions.

## Alternatives

- Gmail with `gmail.metadata`: closest to the plan's "Mail Guardian", but restricted scope (CASA) – deferred to an owner decision.
- Microsoft Calendar instead of Google: possible with `Calendars.ReadBasic`; Google Calendar has the larger user base in our target group.
- Supabase Vault for tokens: ties tokens to the database role; envelope encryption with a KEK outside the database is already in place (ADR 0008).
- Implicit flow / tokens in the browser: not allowed for confidential clients and would expose tokens to the client.

## Consequences

- Owner tasks before production: Google Cloud project with OAuth consent screen and verification for the sensitive scope; Microsoft Entra app registration (multi-tenant + personal accounts); redirect URIs `<APP_URL>/api/v1/integrations/<provider>/callback`.
- Without these, the UI shows the integrations as "not available on this server"; everything else in phase 7 works.
