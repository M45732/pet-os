# 0015 Desktop client: Tauri 2 with a hub window

- Status: Accepted
- Date: 2026-12-15

## Context

Phase 3 adds the desktop body (MASTER_PROMPT 17): a transparent, frameless, always-on-top pet window with optional click-through, a tray, autostart, a context menu, a panel and automatic sync, Windows first, with reproducible performance numbers. The pet logic already exists in TypeScript packages (life engine, protocol, sprite player, API client); the web client shows how sync works (server wins, realtime hint, refetch, local prediction).

## Decision

- **App:** `apps/desktop`, Tauri 2 with a Vite + React WebView frontend. Rust stays small: OS credential store, launch flags, window lifecycle (panel close hides), single instance, autostart plugin. Everything else (tray, context menu, window flags, sync) uses the Tauri JS API with a least-privilege capability file.
- **Two windows, one hub:** the transparent `pet` window is the hub. It owns the only Supabase client (one token refresher, one realtime channel) and the API client. The `panel` window (sign-in, pet card, settings) is a view: it renders hub state received via Tauri events and sends validated requests (`src/lib/bridge.ts`, Zod on both sides). Two independent Supabase clients would race on refresh-token rotation, which can revoke the session.
- **Sessions:** Supabase auth storage is the OS credential store via the `keyring` crate (Windows Credential Manager, macOS Keychain, Secret Service), chunked because Windows limits a credential blob to 2560 bytes. Never `localStorage`.
- **Settings:** non-secret device preferences (always on top, click-through, performance mode, size, position) in the app origin's `localStorage`, validated with Zod and tolerant of bad data. They are not pet state and stay on the device until phase 4 adds device records.
- **API access:** the WebView calls `/api/v1` cross-origin. The web app's `proxy.ts` answers CORS only for the Tauri origins (`http://tauri.localhost`, `tauri://localhost`, `https://tauri.localhost`) plus `API_CORS_ORIGINS`, without credentials, so only Bearer tokens work cross-origin. The Tauri HTTP plugin (requests from Rust, no CORS) was not chosen to keep one network path for all clients.
- **Placement:** pure geometry (`src/lib/geometry.ts`) on monitor work areas in physical pixels: default bottom-right above the taskbar, saved position restored only when it is still on a connected monitor, clamped after every drag, size changes keep the feet in place.
- **Performance modes:** `off` (full animation), `reduced` (still frames, no timers), `hidden` (gaming mode, window hidden; sync continues). The sprite player stops while the window is hidden.
- **Demo mode:** `--demo` shows a local pet without sign-in or network. It exists for the benchmark and for UI checks without a backend; it never writes anything.

## Alternatives

- Electron: bundles Chromium per app, much higher memory; Tauri uses the system WebView2.
- Separate Supabase clients per window: simpler code, but refresh-token rotation races between windows.
- Tray and settings in Rust: native, but duplicates i18n catalogues in Rust; the JS API covers the needs.
- Session in Tauri Stronghold: extra password/salt handling; the OS credential store is the platform's intended place.

## Consequences

- The pet window must stay alive while the app runs (it is hidden, not closed, in gaming mode).
- Desktop UI texts live in `packages/i18n` (`desktop.*`).
- A Windows CI job builds the app and an unsigned NSIS installer and runs `apps/desktop/scripts/benchmark.ps1`. Code signing and auto-update follow for production (MASTER_PROMPT 17).
- Device registration, presence and per-device permissions come in phase 4; then settings such as "primary body" move to the server.
