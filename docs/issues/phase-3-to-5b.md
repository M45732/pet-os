# Phases 3 to 5b (outline)

Detailed when the phase starts. Each issue gets the full field set then. Phase 3 is detailed in [phase-3.md](phase-3.md).

| ID     | Phase | Goal                                                                               | Key acceptance                          | Security focus                               |
| ------ | ----- | ---------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------- |
| P3-01  | 3     | Tauri 2 app: transparent, frameless, always-on-top, click-through, tray, autostart | Windows build in CI on Windows runner   | no keystroke content, abstract counters only |
| P3-02  | 3     | Desktop sprite player + realtime sync                                              | same state as web                       | –                                            |
| P3-03  | 3     | Performance benchmarks incl. WebView2 memory                                       | reproducible script, numbers documented | –                                            |
| P4-00  | 4     | Test foundation per MASTER_PROMPT 0.8, detailed in [phase-4.md](phase-4.md)        | coverage gates, first E2E test in CI    | no secrets in CI fixtures                    |
| P4-01  | 4     | Device registration, capabilities, permissions                                     | criterion 13 (devices)                  | device tokens revocable                      |
| P4-02  | 4     | Presence engine with leases and deterministic conflict resolution                  | simulated-clock tests; criterion 8      | –                                            |
| P4-03  | 4     | Travel animation, offline/reconnect                                                | criterion 5                             | replay protection                            |
| P5-01  | 5     | Worker on Railway with `agent_tasks` queue (ADR 0005)                              | criterion 11 (survives restart)         | leases, budgets                              |
| P5-02  | 5     | Provider adapters + policy registry                                                | criterion 20                            | default deny, CI check                       |
| P5-03  | 5     | OpenRouter managed API + BYOK with envelope encryption                             | criterion 18                            | ADR 0008                                     |
| P5-04  | 5     | Chat with personality and memory engine                                            | criteria 9, 10                          | untrusted content labelling                  |
| P5-05  | 5     | Approvals, cost limits, kill switch                                                | criteria 12, 15, 21                     | server-side policy                           |
| P5-06  | 5     | AI disclosure + crisis path                                                        | criterion 22                            | tests                                        |
| P5b-01 | 5b    | Pairing, runtime identity, outbound WS                                             | criterion 19                            | ADR 0009                                     |
| P5b-02 | 5b    | Signed tasks, results validation, limits, audit                                    | contract tests                          | nonce, expiry                                |
| P5b-03 | 5b    | Revocation and kill switch                                                         | criteria 13, 21                         | –                                            |
| P5b-04 | 5b    | Docker image amd64/arm64 + docs                                                    | image builds in CI                      | no inbound ports                             |
