# Phase 3 – Desktop body

Common fields unless stated: **Security:** least-privilege Tauri capabilities, no input capture, tokens only in the OS credential store. **Tests:** unit tests (Vitest, `cargo test`), Windows build in CI. **Dependencies:** phase 2 (pet API, realtime, sprite assets).

### P3-01 Tauri 2 app shell

- **Goal:** `apps/desktop` with a transparent, frameless, always-on-top (configurable) pet window, optional click-through, tray, optional autostart, context menu, single instance.
- **Requirements:** multiple monitors, HiDPI, taskbar and screen edges respected; panel window for sign-in and settings; settings persisted locally.
- **Acceptance:** Windows build and NSIS installer in CI on a Windows runner; placement unit tests; manual protocol in `docs/DESKTOP_CAPABILITIES.md`.
- **Security:** no keystroke content, no window titles, no process list; CSP `https:`/`wss:` only. **Phase:** 3

### P3-02 Desktop sprite player and realtime sync

- **Goal:** same pet state as web: sprite player for the manifest states, realtime hint → refetch, local prediction, commands with idempotency keys.
- **Requirements:** one Supabase client per app (hub window, ADR 0015); CORS for the Tauri origins in the API (Bearer only).
- **Acceptance:** bridge and CORS unit tests; same state as web (manual protocol step 7 once a Supabase project exists). **Phase:** 3

### P3-03 Performance benchmarks incl. WebView2 memory

- **Goal:** reproducible measurement of CPU and memory of the app plus its WebView2 processes; performance modes (full, reduced, hidden).
- **Acceptance:** `apps/desktop/scripts/benchmark.ps1`, run in CI, numbers in `docs/PROGRESS.md` with machine details. No performance promise before real-hardware runs. **Phase:** 3
