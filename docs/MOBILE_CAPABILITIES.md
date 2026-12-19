# Mobile capabilities (phase 6)

Status: implemented in `apps/mobile` (Expo SDK 58), architecture in ADR 0018. Everything here needs a **development build** (`eas build --profile development` or `npx expo run:android|ios`); Expo Go shows the features as "not available".

## What the phone body does

| Feature                                             | Platform     | How                                                                                                                                                                                               | Capability / permission                                             | Tested                                                                                   |
| --------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Home Screen widget (small, medium)                  | iOS          | `expo-widgets` + `@expo/ui/swift-ui`, `src/widgets/PetWidget.ios.tsx`; timeline of predicted states (6 h, 30 min)                                                                                 | `render.widget` (default on)                                        | content: core unit tests; bundle for iOS (`bundle:check`); device: manual protocol below |
| Lock Screen widgets (rectangular, inline, circular) | iOS          | same widget, families `accessory*`                                                                                                                                                                | `render.widget`                                                     | as above                                                                                 |
| Home screen widget                                  | Android      | `expo-widgets` (`enableAndroid`) + `@expo/ui/jetpack-compose`, `PetWidget.android.tsx`; snapshot on every refresh                                                                                 | `render.widget`                                                     | content: unit tests; native compile: CI `mobile-android`; device: manual protocol        |
| Live Activity + Dynamic Island (sleeping pet)       | iOS 16.2+    | `createLiveActivity('PetSleep')`: energy, predicted wake-up time; ended when the pet is awake                                                                                                     | `render.live_activity` (default on)                                 | prediction: unit tests (`predictWake` matches the life engine); device: manual protocol  |
| Wake-up reminder                                    | iOS, Android | `expo-notifications`, local date trigger at the predicted wake-up; no push service                                                                                                                | `action.show_notification` + OS                                     | device: manual protocol                                                                  |
| Pet over other apps (overlay)                       | Android 8+   | local module `modules/pet-system`: foreground service (`specialUse`) + overlay view drawn in code; drag, tap opens the app; shown while the app is in the background and the pet is on this phone | `render.overlay` + OS "display over other apps"                     | native compile: CI; device: manual protocol                                              |
| Notification access (counts only)                   | Android      | `NotificationListenerService` counts per category (`message`, `email`, `calendar`, `call`, `other`) per day                                                                                       | `sensor.notifications` (default **off**) + OS "notification access" | native compile: CI; device: manual protocol                                              |
| Permission screen "On this phone"                   | iOS, Android | `app/system.tsx`: system status, app switch (device permission), data use per feature, links to system settings                                                                                   | all of the above                                                    | typecheck, bundle                                                                        |
| Capability sync                                     | all clients  | heartbeat `capabilities` (ADR 0018); new capabilities get default permissions, user choices stay                                                                                                  | —                                                                   | SQL test `70_phase6_mobile.sql`, handler unit tests                                      |

Not possible on iOS (plan section 16, never built): overlay over other apps, reading other apps' notifications, free background execution, Picture-in-Picture tricks.

## Two gates

Every feature needs the **system permission** (only the user grants it, in system settings) **and** the **device permission** of this phone in pet-agent (switch on "Devices" and "On this phone"). If either is off the feature stops at the next sync: the widget shows a neutral placeholder without pet data, the Live Activity ends, the overlay service stops, notification counting stops and the counters are cleared. Sign-out clears widgets, Live Activities, the overlay and scheduled reminders.

## Data use

- Widgets and Live Activities get the pet name, mood text, level and need values, computed on the phone from the pet state the app already has. Nothing is sent for them.
- The overlay draws only the pet; it does not read the screen or other apps.
- Notification access keeps five daily counters in app-private storage. Content, titles, senders and package names are never read into storage, logged or sent. The counters are not uploaded in phase 6.
- No push tokens are created or sent (push is deferred, see PROGRESS blockers).

## Build and run

```bash
pnpm --filter @pet-agent/mobile exec expo prebuild --platform android   # generates android/ (not committed)
cd apps/mobile/android && ./gradlew assembleDebug
pnpm --filter @pet-agent/mobile exec expo run:ios                       # macOS + Xcode
eas build --profile development --platform android|ios                  # needs the owner's Expo account
```

`app.json`: bundle id / package `dev.petagent.app`, widget extension `dev.petagent.app.widgets`, app group `group.dev.petagent.app`. The app group and the widget extension need to be registered in the Apple developer account before the first iOS build (owner).

## Manual device protocol

Run on one Android phone (Android 14+) and one iPhone (iOS 17+) with a development build, signed in, pet hatched:

1. Add the widget (Android: long-press home screen → Widgets → pet-agent; iOS: Home and Lock Screen). Expect name, mood line, level and the three lowest needs. Feed the pet in the app → the widget updates.
2. Turn off "Widget" on "On this phone" → the widget shows the placeholder without pet data.
3. iOS: put the pet to bed → a Live Activity appears on the Lock Screen and in the Dynamic Island with the predicted wake-up time; wake the pet → it disappears.
4. Allow notifications, put the pet to bed → a reminder arrives at the predicted time (or not at all if the pet was woken).
5. Android: "Pet over other apps" → open system settings → allow → back in the app, switch the app to the background → the pet floats; drag it; tap opens the app; call the pet to another device → the overlay disappears.
6. Android: allow notification access, turn "Pet may use this" on → send yourself a message → "Counted today" grows; turn the switch off → counter resets and stops.
7. Devices screen on another client: the phone lists `render.widget`, `render.live_activity` (iOS) or `render.overlay`, `sensor.notifications` (Android).

Results are recorded in `docs/PROGRESS.md` once hardware runs exist.
