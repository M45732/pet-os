# Security model

Priorities (MASTER_PROMPT 0.3): security and tenant isolation first.

## 1. Trust boundaries

| Zone                                                                        | Trust                            | Examples                                           |
| --------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------- |
| Server (Vercel routes, Railway worker, Postgres)                            | trusted                          | holds service-role key, KEK                        |
| Authenticated client (web, mobile, desktop)                                 | user-trusted, not system-trusted | can be modified by its user                        |
| Personal Runner                                                             | trusted by its user only         | can be modified by its user; results are validated |
| External content (mail, web pages, notifications, MCP output, model output) | untrusted                        | marked as untrusted in model context               |

## 2. Authentication

```mermaid
sequenceDiagram
  participant U as User
  participant C as Client (web/mobile)
  participant SA as Supabase Auth
  participant API
  U->>C: enter e-mail
  C->>SA: signInWithOtp(email)
  SA-->>U: e-mail with 6-digit code / magic link
  U->>C: code
  C->>SA: verifyOtp
  SA-->>C: session (access JWT + refresh token)
  C->>API: request with Bearer JWT (mobile) or cookie (web)
  API->>SA: getUser() validates JWT
  API-->>C: response scoped to user
```

- Web: cookies via `@supabase/ssr`, `httpOnly` refresh handled by the library; session refresh in `proxy.ts`.
- Mobile: tokens in Expo Secure Store (chunked if larger than the store limit).
- Desktop: tokens in the OS credential store via Rust (`keyring`; chunked for the 2560-byte Windows limit); one Supabase client per app in the hub window (ADR 0015). The WebView has a least-privilege capability set and a CSP limited to `https:`/`wss:`. PC control (ADR 0028, opt-in) runs only a closed set of actions, never clicks or types in known command lines or password fields; Rust asks in a native dialog, which the WebView cannot answer: by default before each one, or before critical ones or never if the user chose so (ADR 0032; the level is kept by Rust under a key that the WebView's commands refuse, and loosening it needs a native yes). With the user's ChatGPT plan (ADR 0029, opt-in) ChatGPT may name the steps, under the same level; at `full`, text on the screen that misleads ChatGPT is not stopped by a question; its tokens stay in Rust and the credential store (`chatgpt.*`, refused to the WebView). Commands from the web (ADR 0031, opt-in at the PC with a native yes) are fetched and run by Rust, never passed through the WebView; the level applies unchanged, each browser session needs one native yes at the PC before its first command runs, only the session that sent a command may answer its questions (never the PC's own), and at `full` an allowed browser operates the PC within the closed set of actions without a question. MCP servers (ADR 0035, opt-in per server with a native yes to the exact command) are found, started and used by Rust only for ChatGPT tasks from the panel or, under the rules of ADR 0031, from the web, which cannot allow a server; the level applies to every tool, tools that run commands are never offered, but a server itself runs with the user's rights.
- Desktop and mobile can also sign in with a one-time code that the signed-in web app shows (ADR 0030): 10 minutes, audited, rate limited, web cookie only.
- Google and Apple sign-in prepared in config, enabled after OAuth clients exist (blocker in PROGRESS).
- Devices and runners get their own revocable credentials (phases 4, 5b).
- Personal Runners (phase 5b, ADR 0009): Ed25519 key pair generated on the runner, paired with a hashed one-time code; every request is signed (method, path, runtime id, growing sequence number, body hash) and the server keeps the last sequence number, so there is no bearer token to steal and no replay. Tasks are server-signed envelopes with a nonce that is valid for one result; results never write state directly (the server filters and writes). The envelope key `RUNNER_SIGNING_KEY` lives only in the web app's secret store.

## 3. Authorization

- Database: RLS default deny; owner policies `user_id = auth.uid()`.
- API: every handler resolves the user from the session, never from the body.
- Agent and tools: policy check outside the LLM (see ARCHITECTURE §7).
- Service role used only server-side, always with explicit tenant filter.

## 4. STRIDE per component

| Component | Spoofing                                                               | Tampering                                                                                                      | Repudiation                                                                    | Information disclosure                                                                           | Denial of service                                                                       | Elevation of privilege                                                                 |
| --------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Web/API   | stolen session → short JWT TTL, refresh rotation                       | body tampering → Zod, server-side domain logic                                                                 | audit_logs for security actions                                                | RLS, no secrets in client bundles, CSP                                                           | rate limits per user/IP, body size limits                                               | no client-supplied `user_id`; service role only server-side                            |
| Worker    | forged task → tasks only from DB                                       | task row tampering → only server writes                                                                        | agent_runs log model, tokens, cost, tools                                      | per-run context of one user/pet                                                                  | budgets, max iterations, timeouts                                                       | tool policy outside LLM; kill switch                                                   |
| Runner    | fake runner → pairing code + key pair, signed requests, replay counter | forged tasks → server-signed envelope, nonce; modified results → lease + nonce + provider check, output filter | local audit (no content) + `agent_runs`, audit `runtime.pair`/`runtime.revoke` | task carries only the prompt; local keys never leave; same 403 for unknown/revoked/bad signature | rate limit per runtime and per IP for pairing, one task per user at a time, 90 s leases | `allowedTools` always empty, no remote shell                                           |
| Desktop   | fake device → device credentials                                       | modified client → server authoritative                                                                         | device sessions logged                                                         | only abstract input counters, privacy filter                                                     | performance mode                                                                        | signed, single-use, expiring local actions                                             |
| Mobile    | as web                                                                 | as desktop                                                                                                     | as desktop                                                                     | Secure Store; no other-app content on iOS                                                        | –                                                                                       | as desktop                                                                             |
| Supabase  | –                                                                      | migrations reviewed; no client write policies                                                                  | –                                                                              | RLS tests with two users                                                                         | connection pool limits                                                                  | `security definer` functions with fixed `search_path` and explicit `auth.uid()` checks |

## 5. Agent security

Threats: prompt injection, unauthorised tool calls, credential leakage, exfiltration, privilege escalation, uncontrolled execution, cost attacks, loops, cross-tenant access.

- Untrusted content is wrapped and labelled in prompts; it cannot change policy.
- Side-effecting actions (send, modify files, buy, control devices) need user approval by default.
- Autonomous actions only within explicit grants (scope, duration, budget).
- Global and per-user kill switch for agent, sensors, runners, autonomous tasks.
- Implemented in phase 5: the model has no tools; its only side effect is proposing memories, which need approval and pass the rule check twice. User text is placed in user messages, never in the system prompt. Kill switches (user and system) are checked at claim and before every model call. Budgets are checked before the request. One running task per user limits loops and cost attacks. `app_task_context` returns data for exactly one user and pet.
- BYOK keys: AES-256-GCM per key with a random data key wrapped by the KEK; AAD binds ciphertext to user, provider and connection; decrypted only inside the worker for one call; never logged, never returned (only a 4-character hint).
- Implemented in phase 7 (ADR 0019): tools are offered and authorised by a pure server-side policy (skill installed and enabled, permission granted, integration connected, kill switches, ≤ 4 calls per task, strict argument schemas); writes the user did not ask for in the same chat turn become approvals that run exactly as approved; external data (calendar, mail, MCP) is wrapped as untrusted with forged markers removed; tool calls are audited without arguments; writes stop automatic retries; budgets are re-checked before every model round.
- OAuth (ADR 0020): PKCE S256, hashed single-use state bound to the user, tokens sealed with the KEK (AAD binds user and provider), refresh and revocation handled, tokens never reach clients or logs. MCP client: https only, literal private/loopback hosts refused, no redirects, tool allow-list, operator-configured only (DNS rebinding to private addresses is not covered yet; MCP stays off for users).
- Skill marketplace threat (2026 incidents on other agent platforms' skill markets, details to be researched): third-party skills are untrusted code, isolated, signed manifests, review — not in MVP.

## 6. Secrets

- No secrets in the repo; `.env.example` only. gitleaks in CI.
- Service-role key and KEK only in Vercel/Railway server env.
- Integration credentials encrypted (ADR 0008).

## 7. Supply chain

Lockfile committed, `pnpm audit` in CI, Dependabot, no install scripts from unknown packages without review (`pnpm` `onlyBuiltDependencies`).
