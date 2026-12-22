# Phase 6 – Mobile System Integration

## P6-01 Capability sync and permission management

- **Goal:** the server knows what the installed app can do; the user decides what it may do (plan 13, 16).
- **Description:** heartbeat field `capabilities` (ADR 0018); `app_device_heartbeat` replaces capabilities, adds default permissions only for new ones, never changes user choices; mobile screen "On this phone" (`app/system.tsx`) with system status, pet switch and data use per feature.
- **Acceptance:** an app update reporting `render.widget` gets the widget permission (default on) and `sensor.notifications` stays off; removed capabilities disappear; invalid lists are refused; other users cannot sync someone else's device.
- **Security:** device token required; no new table, no client write policy.
- **Tests:** `supabase/tests/70_phase6_mobile.sql`, `device-handlers.test.ts`, `device-handlers.pg.test.ts`.
- **Status:** done.

## P6-02 Widgets (iOS Home/Lock Screen, Android home screen)

- **Goal:** the pet, its mood and next needs on the home and lock screen.
- **Description:** `expo-widgets` with `@expo/ui` layouts (`src/widgets/PetWidget.{ios,android}.tsx`); content from `petWidgetProps` / `petWidgetTimeline` in `@pet-agent/core`; placeholder without permission or sign-in.
- **Acceptance:** props carry only name, texts and numbers; iOS timeline predicts 6 h ahead; Android updates on refresh.
- **Tests:** `packages/core/src/widgets/widgets.test.ts`, `bundle:check`, CI `mobile-android`; device protocol in `docs/MOBILE_CAPABILITIES.md`.
- **Status:** done (device protocol pending hardware).

## P6-03 Live Activity, Dynamic Island, wake-up reminder

- **Goal:** a sleeping pet shows its energy and expected wake-up time on the iOS Lock Screen and Dynamic Island; both platforms can remind when it wakes.
- **Description:** `createLiveActivity('PetSleep')`, `predictWake` with the life engine; local notification via `expo-notifications`; no push yet.
- **Acceptance:** activity starts when the pet sleeps and ends when it is awake or permissions are off; prediction matches the life engine.
- **Tests:** core unit tests; device protocol.
- **Status:** done (push deferred: needs APNs/FCM credentials).

## P6-04 Android overlay and notification listener (local Expo module)

- **Goal:** the pet floats over other apps; it notices busy notification days without reading content (plan 16, Google Play rules).
- **Description:** `apps/mobile/modules/pet-system` (Kotlin): `specialUse` foreground service with a code-drawn overlay view; `NotificationListenerService` counting five categories per day in app-private storage; JS wrapper with `null` fallback.
- **Acceptance:** overlay only with system permission, pet permission and the pet on this phone, hidden while the app is open; counting only with system access and pet permission, counters cleared when turned off.
- **Security / privacy:** no content, titles, senders or package names stored or sent; Play Console declarations needed before release.
- **Tests:** CI `mobile-android` compiles the module; device protocol.
- **Status:** done (device protocol pending hardware).

## P6-05 Development builds and EAS

- **Goal:** reproducible native builds.
- **Description:** `expo-dev-client`, `eas.json` (development, preview, production), Continuous Native Generation (`android/`, `ios/` not committed), CI job `mobile-android`.
- **Acceptance:** CI assembles the Android debug app; iOS and EAS cloud builds need the owner's Apple and Expo accounts.
- **Status:** done for Android CI; iOS build blocked on accounts.
