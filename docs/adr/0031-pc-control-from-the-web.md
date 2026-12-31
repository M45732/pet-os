# 0031 PC control from the web

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

The owner wants to operate the Windows PC easily from the web app. PC control (ADR 0028), the ChatGPT plan (ADR 0029) and the levels of trust (ADR 0032) only work at the PC itself. MASTER_PROMPT 13 asks for authenticated, authorised, time-limited, single-use instructions with an audit entry and a kill switch, and forbids a generic remote shell. ADR 0032 leaves control from other devices to its own rule.

## Decision

- **A sentence, not a script.** The page `/pc` sends what the user typed. The server reads it with the shared fixed rules (`packages/core/src/pc`) into the closed set of actions, or marks it as "only ChatGPT can read this". ChatGPT runs on the PC with the user's plan, as before. Terminals and password fields stay blocked.
- **The level set at the PC applies unchanged** (owner decision, 2026-12-31): at "full access" nothing asks, also not for commands from the web. We had recommended to keep asking before critical steps. The level cannot be changed from the web.
- **Questions are answered in the browser.** Rust builds the question text and accepts a yes only for the question that is open, within 60 s. Only the browser that sent the command may answer (`pc_other_browser`). The PC's own session can neither send nor answer commands (`pc_own_session`), so a compromised WebView cannot approve itself.
- **Off by default, switched on at the PC only**, with a native yes. Rust keeps the switch under `pc-control:remote` (a key the WebView's commands refuse, as in ADR 0032) in the OS credential store, bound to one device id: with another account it is off again. The device reports the capability `action.execute_approved_task` only while the switch is on, and the server also needs the permission in the device overview.
- **Each browser needs one native yes at the PC** (owner decision, 2026-12-31; found by the Codex security review: otherwise a stolen login could send a command and approve it itself). The server stores the auth session with the command and hands it to the PC. For an unknown session Rust runs nothing, ends the command with `browser_new` and opens a native question with a short code; the page shows the same code, taken from its own session. After the yes the user sends the command again. Rust keeps the allowed sessions (up to 20) next to the switch. Signing in anew counts as a new browser; switching web control off forgets all of them. A no is not asked again, and after three no unknown browser opens a question until web control is switched off and on.
- **Rust fetches and runs the command** (`remote.rs`), not the WebView. The WebView only says when to look and lends the session and the device key. The API address is compiled in, HTTPS only, no redirects.
- **One row per command** (`pc_commands`): one active per device, claimed exactly once, expires after 90 s if nobody claims it, fails after 60 s without a sign of life. The PC reports every 2 s; the answer carries stop and the user's answer. After 20 s without contact the PC stops by itself.
- **Stop** works from the web, from the panel, by switching web control or PC control off, with the user's agent pause and with the system switch `agent`.
- **Hints, not polling:** `pc.command.changed` on the pet topic (ids and status only) wakes the PC; each heartbeat (30 s) looks as well in case a hint got lost.
- **Audit** entries for created, answered, cancelled and finished commands, without the sentence. Commands are deleted after 30 days and are part of export and account deletion. Screenshots stay on the PC.

## Not signed

`DEVICE_PROTOCOL.md` planned instructions signed by the server. Here the PC fetches the command itself over TLS from the compiled-in address, bound to its session, device key and one claim. A signature would only add something if the command passed through an untrusted party; the WebView is the only one on the way, and it is left out.

## Alternatives

- Keep the allowed browsers in the database and let the PC confirm them with its device token: the WebView holds that token too, so it could approve a browser by itself.
- Remote desktop (picture and mouse in the browser): much more power and data than needed, and no rules per action.
- Let the WebView fetch and forward the command: simpler, but then it could invent one.
- Always ask before critical steps from the web: recommended, not chosen by the owner.

## Consequences

- At "full access", whoever uses an allowed browser (or steals its session) can operate the PC within the closed set of actions, without a question. The native dialog says so. A new login with the user's account cannot.
- The PC trusts our server to name the session of a command.
- A WebView that is already compromised when the user says yes to the switch could name another account's device. Later it cannot change it.
- The web page needs the PC to be on, signed in and online. Nothing is stored for later.
- The list of critical words from ADR 0032 is not complete; that counts here too.
