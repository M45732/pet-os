# 0033 Installable web app first, native phone apps later

- Status: Accepted
- Date: 2026-12-31

## Context

The owner wants the pet on the phone as a web app first, then test the Android app, and iOS last. The web app had no manifest, icons or phone layout.

## Decision

- Web app manifest and icons drawn from our own pet art (`scripts/generate-web-icons.mjs`). The installed app opens `/pet` without browser bars.
- Below 1024 px the navigation is a bar at the bottom: Pet, Chat, Collection, Devices and "More".
- A small service worker (`public/sw.js`) keeps one static offline page. API answers and signed-in pages are never cached: the server stays authoritative and no personal data is left in the cache.
- An installed web app on iOS has its own storage, and links from e-mails open in Safari. The login there offers only the code from the Devices page (ADR 0030). On Android the installed app shares the browser's session.
- `/pet` shows phone browsers how to install, until dismissed.

## Alternatives

- Caching pages for offline use: shows old pet states and stores personal data on the phone.
- Handing the session to the installed app through its start URL: would put a sign-in secret into a URL and the home screen entry.

## Consequences

- No push notifications yet; web push would need its own ADR (VAPID keys, storage of subscriptions).
- Once sign-in e-mails carry a code (own SMTP), the installed iPhone app can offer the e-mail again.
