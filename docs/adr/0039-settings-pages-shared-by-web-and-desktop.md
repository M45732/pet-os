# 0039 Settings pages shared by web and desktop

- Status: Accepted
- Date: 2027-01-02

## Context

The web app had pages for AI, memories, skills, devices and the account. The desktop panel had none of them, only settings of the app itself. The owner noticed that options were missing on the PC. A second version of these pages for the desktop would fall behind again.

## Decision

- **One set of pages.** `packages/settings-ui` holds the five pages. Both apps pass in an API client; what differs (device session, navigation after saving, provider consent pages) comes in as props.
- **The panel still has no session** (ADR 0015). It sends API calls as events to the pet window, which makes them. Only the methods in `SETTINGS_API_METHODS` are possible, and an answer that arrives after another account signed in is dropped.
- **After a change the pet window catches up itself:** AI settings reload the chat, device changes send a heartbeat, a deleted account signs this PC out.
- **Tailwind on the desktop only for these pages,** as layers without the global reset. The panel's own styles are not in a layer and win.
- **Panel with two areas,** the pet and the settings. The pet, ChatGPT and PC control stay mounted while hidden, because they can wait for a browser, a native question or a running task.
- **Theme and language** of the desktop app are settings of this PC; "System" follows Windows. The language in the account stays a separate value, as on the web.

## Alternatives

- Show the web app inside the panel: needs a second sign-in and opens the app's window to remote pages.
- Give the panel its own Supabase client: two refreshers for one session.

## Consequences

- A change in `packages/settings-ui` needs a look at both apps.
- Connecting Google or Microsoft (the consent returns to a browser signed in to the same account) and creating sign-in codes (only for sessions of the web app, ADR 0030) need a browser. The panel has buttons that open the page `/skills` or `/devices` there; it names the page, Rust adds the address the app was built for. A browser that is not signed in shows the sign-in page first.
- Not on the desktop: collection, friends, runners and plans.
- The mobile app keeps its own screens.
