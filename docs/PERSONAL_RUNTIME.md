# Personal Runner (Phase 5b)

Deutsch unten. Protocol decision: [ADR 0009](adr/0009-runner-protocol.md). Setup: [SELF_HOSTING.md](SELF_HOSTING.md).

## What it is

A small Node program (`apps/runner`, command `pet-runner`) that the user runs on their own computer, server or NAS. When the user chooses it on the **Runner** page, it writes the pet's chat replies and check-ins with the user's own API key (OpenRouter, OpenAI, Anthropic) or a local model (Ollama, LM Studio, any OpenAI-compatible server). The key never leaves that machine; pet-agent pays nothing and records the run as user-paid (`cost_micro_usd = 0`).

What it is **not**: no remote shell, no tools, no file access, no inbound ports. `allowedTools` in every task is empty and the runner rejects any task that asks for one.

## Flow

```mermaid
sequenceDiagram
  participant U as User (web)
  participant API as pet-agent API
  participant W as Worker
  participant R as Runner (user machine)
  participant M as Model (local or user key)
  U->>API: POST /runtimes/pairing → one-time code
  R->>API: POST /runner/pair {code, publicKey}
  API-->>R: runtimeId, serverPublicKey
  U->>API: chat message (provider mode "runner")
  W->>W: build prompt, hand off (executor = runner)
  loop every 5 s
    R->>API: POST /runner/claim (signed)
  end
  API-->>R: envelope {payload, signature}, nonce, 90 s lease
  R->>R: verify signature, runtime, expiry, nonce, provider, no tools
  R->>M: messages
  M-->>R: text
  R->>API: POST /runner/tasks/<id>/result {nonce, text, tokens}
  API->>API: lease + nonce + provider check, output filter, write chat
```

## Security properties

| Property                               | How                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Only outbound connections              | HTTPS polling; the runner never listens                                                                                                                            |
| Runner identity                        | Ed25519 key pair generated on the runner; only the public key is sent                                                                                              |
| No replay                              | per-request signature over method, path, runtime id, sequence number and body hash; the server keeps the last sequence number                                      |
| Own user only                          | claims return only tasks of the runtime's user (SQL, `app_runner_claim`)                                                                                           |
| Signed, single-use, time-limited tasks | server-signed envelope, fresh nonce per claim, expiry = lease end; the runner remembers used nonces; the server accepts one result per nonce                       |
| Allowed providers only                 | the server lists them per task (registry, environment, consents, kill switches) and checks the provider again on the result                                        |
| Credentials stay local                 | key in env or a file (`PET_RUNNER_API_KEY_FILE`); identity file 0600 in a 0700 directory, optionally encrypted (`PET_RUNNER_PASSPHRASE`, scrypt + AES-256-GCM)     |
| Limits                                 | server budget (`maxOutputTokens` ≤ 2048, one task at a time) plus local `PET_RUNNER_MAX_TASKS_PER_HOUR` and `PET_RUNNER_MAX_OUTPUT_TOKENS`                         |
| Audit                                  | local `audit.jsonl` (task id, provider, model, tokens, duration; never content); server keeps `agent_runs` and audit log entries `runtime.pair` / `runtime.revoke` |
| Revocation                             | Runner page → Disconnect: status `revoked`, leased tasks return to the queue, the runner gets 403 and exits with code 3                                            |
| Kill switch                            | remote: AI settings → "Stop all runners" (or the agent kill switch); local: `pet-runner pause` (file `PAUSED`) or `PET_RUNNER_PAUSED=1`                            |

Local models need the consents `model_licence_responsibility` and `background_execution` (Runner page checkbox). In staging and production only OpenRouter is enabled today; local providers are `experimental` in the registry and enabled in development and test only, until the provider review approves them (PROVIDER_COMPLIANCE.md).

## Not in the MVP (plan 11.6)

Offline task queue, QR pairing, Unraid template, native installers, NAS packages, OS keychain storage, WebSocket transport.

---

## Deutsch: Kurzfassung

Der Personal Runner ist ein kleines Programm auf deinem eigenen Rechner oder Server. Er schreibt die Antworten deines Pets mit deinem eigenen API-Schlüssel oder einem lokalen Modell. Er baut nur ausgehende HTTPS-Verbindungen auf, nimmt nur vom Server signierte, einmalige und zeitlich begrenzte Aufgaben für dein Konto an und hat keine Werkzeuge, keinen Dateizugriff und keine Fernsteuerung. Schlüssel bleiben auf deinem Gerät. Du kannst ihn jederzeit auf der Runner-Seite trennen oder mit dem Kill-Switch stoppen, lokal mit `pet-runner pause`.
