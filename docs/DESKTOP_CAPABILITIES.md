# Desktop capabilities (phase 3)

Status: implemented in `apps/desktop` (Tauri 2), Windows first. Architecture: ADR 0015.

## What the desktop body does

| Feature                                              | How                                                                                                                                                                                                                                                            | Tested                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Transparent, frameless pet window, no taskbar button | `tauri.conf.json` window `pet` (`transparent`, `decorations: false`, `skipTaskbar`)                                                                                                                                                                            | Linux smoke run (Xvfb); Windows: manual protocol below                                                     |
| Always on top (configurable)                         | `setAlwaysOnTop`, setting `alwaysOnTop` (default on)                                                                                                                                                                                                           | Linux smoke run                                                                                            |
| Click-through (optional)                             | `setIgnoreCursorEvents`; switched off again from the tray or panel                                                                                                                                                                                             | Linux smoke run                                                                                            |
| Drag to move                                         | press and move ≥ 4 px → `startDragging`                                                                                                                                                                                                                        | Linux smoke run                                                                                            |
| Screen edges, taskbar, several monitors, HiDPI       | pure placement on monitor work areas in physical pixels (`src/lib/geometry.ts`)                                                                                                                                                                                | unit tests (two monitors, 100 % and 150 %, unplugged monitor)                                              |
| Size small / medium / large                          | logical size × factor; feet stay in place                                                                                                                                                                                                                      | unit tests, Linux smoke run                                                                                |
| System tray                                          | open panel, always on top, click-through, performance mode, autostart, quit                                                                                                                                                                                    | Windows: manual protocol                                                                                   |
| Autostart (optional, off by default)                 | `tauri-plugin-autostart`, started with `--autostart`                                                                                                                                                                                                           | Windows: manual protocol                                                                                   |
| Context menu on the pet                              | native menu: hatch / feed / play / sleep / wake, open panel, hide pet                                                                                                                                                                                          | Windows: manual protocol                                                                                   |
| Chat                                                 | in the panel, same conversations as web and mobile (ADR 0038): new, open, delete, stop, regenerate, edit, copy; refetch on a hint and reconnect, polling as a fallback (`packages/chat-ui`)                                                                    | unit tests with two clients; panel in a browser with a stand-in for Tauri; live backend: open              |
| Chat replies with ChatGPT                            | opt-in per PC: claims the user's open messages, also from web and phone, and answers them with the ChatGPT plan (`src/lib/chat-replies.ts`, `ai_chat`, ADR 0034)                                                                                               | unit tests, handlers against PostgreSQL, Rust tests with a stand-in for OpenAI; real account: open         |
| Settings                                             | own area in the panel, also from the tray and the pet menu: theme, language, ChatGPT, PC control, and the web pages for AI, memories, skills, devices and account; connecting Google or Microsoft and sign-in codes open the web app in the browser (ADR 0039) | unit tests; both windows in a browser with stand-ins for Tauri and the API; Windows and live backend: open |
| Reading aloud                                        | setting "Voice": new replies or single ones, with the voice of Windows or a local AI voice (Pocket TTS, downloaded on a click, ADR 0040); stop in the panel and in the pet menu                                                                                | unit and Rust tests; CI makes speech with the real engine; no check on a real PC                           |
| Panel                                                | e-mail OTP sign-in (a code already shown by the web app works without a new mail), onboarding, pet card with needs and actions, settings, sign-out                                                                                                             | Linux smoke run (demo mode); live backend: blocked, see PROGRESS                                           |
| Automatic sync                                       | same as web: realtime hint on `pet:<id>` → refetch, 60 s local prediction, server wins                                                                                                                                                                         | logic shared with web; live check blocked (no Supabase project)                                            |
| Gaming / performance mode                            | `off`, `reduced` (still frames), `hidden` (pet hidden, sync continues)                                                                                                                                                                                         | Linux smoke run; benchmark below                                                                           |
| Single instance                                      | a second start opens the panel of the running app                                                                                                                                                                                                              | Linux smoke run                                                                                            |
| Animations                                           | sprite player for the manifest states (ADR 0007): idle, sleep, eat, happy, greeting …                                                                                                                                                                          | shared player tests                                                                                        |

Later (MASTER_PROMPT 17 "Später", not built): sitting on window frames, walking along the taskbar, reacting to user activity, automatic gaming mode when a full-screen app runs, code signing and auto-update (production).

## PC control (prototype, ADR 0028)

Off by default (panel → "PC control"). The pet understands fixed German and English sentences, asks in a native Windows dialog (how often is up to the user, see below) and then operates the app through Microsoft's `winapp ui`.

| Action                  | Example                                      | Needs winapp |
| ----------------------- | -------------------------------------------- | ------------ |
| Open a Start menu app   | "Öffne Word"                                 | no           |
| Start / pause Spotify   | "Starte die Musik", "Stop the music"         | yes          |
| Click a control by name | "Klicke auf Speichern in Paint"              | yes          |
| Fill a text field       | "Schreibe Jazz in das Feld Suche in Spotify" | yes          |
| Screenshot of a window  | "Mach einen Screenshot von Discord"          | yes          |

The setup includes winapp (x64); nothing else has to be installed. Screenshots are saved in `Pictures\pet-agent`.

Refused: clicking and typing in terminals, PowerShell, the registry editor, the "Run" box and the pet itself; typing into password fields.

### How often the pet asks (ADR 0032)

| Level                       | Asks                                                                                                                                                                                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Always confirm (default)    | before every step                                                                                                                                                                                                                                                                |
| Only confirm critical steps | before steps it recognises as deleting, sending, publishing, buying, accepting or installing, before replacing text, before dragging outside drawing programs, and before every step in windows that suggest banking, payment or passwords, in Settings, Task Manager and setups |
| Full access                 | never                                                                                                                                                                                                                                                                            |

The choice is in the PC control card and counts for fixed sentences and for ChatGPT. A looser level needs a yes in the native dialog; a stricter one counts at once. The recognition uses German and English words and is not complete. The refusals above stay at every level.

### With ChatGPT (ADR 0029)

After "Continue with ChatGPT" in the ChatGPT card, the pet also understands free sentences. ChatGPT names one step at a time from the actions above, plus:

| Action                      | What happens                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| Look at a window            | a picture and the names of the controls go to OpenAI; the dialog, if one appears, says so |
| Draw or drag with the mouse | the mouse moves with the button held, only inside a window that was looked at before      |

The same levels apply; "No" ends the task. Usage counts towards the ChatGPT plan.

### From the web (ADR 0031)

"Accept commands from the web app" in the same card (off by default, needs a native yes and a signed-in account). Each browser needs one more native yes, once: its first command is not run, the PC shows a question with a code and the chat shows the same code; then the user sends it again. Switching off forgets the allowed browsers. In the web chat the user types a sentence and sees the steps, answers questions and stops the command; the page `/pc` shows the state of the PC and the last commands. The level set here applies unchanged: at "Full access" nothing asks, also not for commands from the web. While a command runs, the pet's bubble and the panel show it. Screenshots stay on this PC.

### One input for chat and PC (ADR 0036)

Tasks are typed into the chat input: in the panel, in the web chat, or in the small text field that a click on the pet opens (Escape or another click closes it, a double click opens the panel). Fixed sentences go straight to the PC. For other messages the pet decides, if ChatGPT on this PC writes the chat replies; otherwise "Run on the PC" under the message does it. Always the user's own words run, never text of the model.

A task knows the conversation before it: ChatGPT gets the last chat messages (only if it also writes the chat replies) and how earlier tasks ended, as information; the chat replies know the tasks too (ADR 0037). Tasks typed at the PC are remembered until the app ends or another person signs in.

Not built: keys such as Enter, an audit log for sentences typed at the PC.

## Permissions (least privilege)

`src-tauri/capabilities/default.json` grants the two windows only: show/hide/focus, always on top, ignore cursor events, start dragging, set position and size, read position, size, scale and monitors, menu and tray, events, autostart enable/disable/query, and the six app commands (`launch_options`, `secret_get`, `secret_set`, `secret_delete`, `show_panel`, `quit`). No file system, shell, process, HTTP or global-shortcut plugins. `capabilities/web-pages.json` gives only the panel `open_web_page`, which opens one of two pages of the web app in the browser; the panel names the page, never an address. `capabilities/chatgpt.json` gives only the panel the seven `ai_*` commands; none of them returns a token. `capabilities/chat-replies.json` gives the pet window `ai_models` and `ai_chat` only (text in, text out). `capabilities/pc-remote.json` gives the pet window `pc_remote_status` and `pc_remote_poll`, which looks for a command and never returns it. A task typed at the pet goes to the panel as an event; the panel runs it only while PC control is on. `capabilities/pc-control.json` gives only the panel `pc_status`, `pc_run`, `pc_set_trust`, `pc_remote_status` and `pc_set_remote` (on only after a native yes); `pc_run` runs one action from a closed set after the confirmation the level asks for, and `pc_set_trust` loosens the level only after a native yes.

CSP (`tauri.conf.json`): scripts and styles only from the app, images from the app or `data:`, network only `https:`/`wss:` (plus localhost in dev).

## MCP servers (ADR 0035)

Panel → "PC control" → "MCP servers" lists the servers that ChatGPT / Codex, Claude, Claude Code, Cursor, VS Code and Windsurf use on this PC. Each needs one native yes, then ChatGPT can use its tools for tasks from the shared input, also from the web chat if control from the web is switched on. The questions follow the level of trust. Servers at an address are listed but not supported yet.

## Privacy

- MCP servers: the settings files of the other apps are read on the PC only. Names, descriptions and answers of tools of allowed servers go to OpenAI with a task. What a server itself sends elsewhere is up to that server.

- The desktop client reads no keyboard input, window titles, processes or notifications in phase 3. Exception: PC control (off by default) reads the titles of open windows to find the one the user named, then that window's control names and, before typing, the text field. Only screenshots are stored (in the user's Pictures folder); nothing is sent unless ChatGPT is connected: then free sentences, the last chat messages and results of earlier tasks (ADR 0037), the results of the steps and (confirmed each time at the default level) a window picture with control names go to OpenAI. Commands from the web and their steps (app, control and window names, no pictures) are stored on our server for 30 days. Activity reactions (abstract counters only, MASTER_PROMPT 15) come later behind their own permission switch.
- Sessions live in the OS credential store (service `pet-agent-desktop`), never in files or WebView storage.
- Local settings (position, size, modes) stay on the device.

## Performance benchmark (P3-03)

Method: `apps/desktop/scripts/benchmark.ps1` starts the release build in demo mode (`--demo`, local pet, no network), waits 15 s, then samples the whole process tree (app + all WebView2 processes) once per second for 60 s: CPU share of the machine, working set and private bytes. CI runs it on the GitHub Windows runner for `--performance=off` and `--performance=reduced` and uploads the JSON as artefact `desktop-windows`.

Run it yourself (PowerShell 7, after `pnpm --filter @pet-agent/desktop tauri build`):

```powershell
pwsh apps/desktop/scripts/benchmark.ps1 -Exe apps/desktop/src-tauri/target/release/pet-agent-desktop.exe -Mode off
```

Results: see the table in `docs/PROGRESS.md` (filled only from actual runs). Numbers from a shared CI virtual machine are indicative; no performance promise is made before measurements on real hardware.

## Manual test protocol (Windows)

1. Install the NSIS installer from the CI artefact (unsigned: SmartScreen warns).
2. Start: the pet appears bottom-right above the taskbar, no taskbar button; tray icon present.
3. Drag the pet to each screen edge and onto a second monitor with another scale factor: it stays fully visible and keeps its size; restart: same position.
4. Unplug the second monitor and restart: the pet returns to the primary corner.
5. Tray: toggle always on top, click-through (clicks reach the window below; tray turns it off), performance modes, autostart (sign out and in to Windows: app starts).
6. Double-click the pet: panel opens. Sign in with an e-mail code, create a pet, hatch, feed, play, sleep, wake; right-click menu does the same.
7. Open the web `/pet` page in parallel: actions on either side appear on the other within seconds.
   Write to the pet in the panel: the message appears in the web chat within seconds, and the other way round.
8. Close the panel: the pet keeps running. Quit from the tray: everything exits.
9. Start a second instance: the panel of the first opens, no second pet.
10. PC control: switch PC control on, quit Spotify, enter "Öffne Spotify und starte die Musik". Two questions appear one after the other; after two times "Yes" the music plays. Repeat and answer "No": nothing happens. Enter it again while music plays: the second step says "already the case".
11. PC control: "Öffne den Editor und schreibe Hallo in den Editor" writes the text; a second "Schreibe Welt in den Editor" warns that the text will be replaced. "Mach einen Screenshot vom Editor" shows the picture in the panel. "Schreibe dir in Terminal" is refused.
12. ChatGPT: "Continue with ChatGPT", sign in in the browser, allow the plan. Back in the panel a model list appears. Enter "Öffne Paint und male einen Kreis" and confirm each step without touching the mouse: a circle appears. Repeat and answer "No" once: the task ends. Move the mouse while the pet draws: it stops and the button is released. Sign out: the pet understands only fixed sentences again.
13. Levels: choose "Nur Kritisches bestätigen" and answer "No": the selection stays. Choose it again with "Yes": "Öffne Paint" runs without a question, "Klicke auf Löschen in …" still asks. Choose "Volle Freigabe" with "Yes": nothing asks any more. Back to "Immer bestätigen": no question, and it is still selected after a restart.
14. Chat replies: signed in to pet-agent and ChatGPT, tick "Chat replies with my ChatGPT plan". Write to the pet in the panel and on the web: both get an answer in both places. Quit pet-agent, write on the web, start pet-agent again: the answer arrives. Clear the box: the web asks for consent again.
15. From the web: switch on "Befehle aus der Web-App annehmen" and answer "Yes". On the phone open `/pc`: the PC is ready. In the chat send "Öffne den Editor": nothing opens, the PC asks about a new browser with the same code as the phone; answer "Yes". From now on this phone is not asked about again, also after a restart of the app. At "Immer bestätigen" send "Öffne den Editor": the question appears on the phone, not on the PC; "Ja" opens it, "Nein" does not. Send a longer wish and press "Stopp": the PC stops within seconds. At "Volle Freigabe" nothing asks. Switch it off at the PC: the page says so.
16. One input: with PC control, ChatGPT and chat replies on, click the pet once: a text field opens and the pet stays where it is, also at the edge of the screen. Write "Hallo": the answer appears in the bubble, the panel and the web chat. Write "Öffne Paint": it opens. Write "Male einen Kreis in Paint": the pet says it is for the PC, then the steps run. Drag the pet, press Escape, double click it: the window is small again and the panel opens. Write a wish in the web chat: the same steps appear there. Then write "Jetzt etwas größer" and "Was hast du gerade gemalt?": the pet knows what was meant, at the PC and in the web chat.
17. Conversations: in the panel, start a new conversation and ask what you talked about: the pet does not know. The web chat shows the same empty conversation. Edit your message, stop a reply, answer again, copy a reply, open the old conversation from the list, delete the new one. Switch off the network, send a message: the text comes back into the input.
18. Voice: settings, "Voice", "Listen" speaks with the voice of Windows. Download the AI voices, choose one, "Listen" again. Switch on "Read new replies aloud" and write to the pet: it reads the reply; "Stop reading" in the pet menu ends it at once. Disconnect the network: the voice still speaks. Hide the pet: a new reply stays quiet.

Sources (checked 2026-12-15): Tauri 2 window, tray, menu and capability docs (https://v2.tauri.app/), WebView origin `http://tauri.localhost` on Windows (https://v2.tauri.app/reference/config/#usehttpsscheme), credential blob limit 5 × 512 bytes (https://learn.microsoft.com/windows/win32/api/wincred/ns-wincred-credentialw).
