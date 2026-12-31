# 0028 PC control prototype: winapp behind a native confirmation

- Status: Accepted (prototype)
- Date: 2026-12-29

## Context

The owner wants the pet to operate the Windows PC, for example "open Spotify and start the music". Until now the desktop app deliberately had no process rights (ADR 0015). MASTER_PROMPT requires a user confirmation for controlling devices (24.2), rules enforced outside the LLM, and forbids a generic remote shell (13).

Microsoft's [winapp CLI](https://github.com/microsoft/winappcli) (MIT, public preview, v0.9.0, checked 2026-12-29) reads and operates running apps through Windows UI Automation: [`winapp ui`](https://github.com/microsoft/winappcli/blob/v0.9.0/docs/ui-automation.md).

## Decision

- **Closed action set.** `open`, `play`, `pause`, `click`, `type`, `screenshot`. No shell, free command line, coordinates or synthetic keystrokes. Since 2026-12-31 (owner request) the actions work on all programs instead of three; `open` starts entries of the Windows Start menu only.
- **Confirmation in Rust.** The panel names an action; `pc_control.rs` finds the exact target, then opens a native Windows dialog (`MessageBoxW`) before every single action (since ADR 0032 the user can choose fewer questions). It names the window title, the program file and, for `type`, the full text. The WebView can neither answer nor word that dialog, so a compromised WebView or, later, a wrong model decision cannot act alone. "No" is the default button, an answer after 60 seconds is ignored, one action runs at a time.
- **Right window, right control.** Windows are matched by program name, then by the app part at the end of the title; different programs that match equally are refused. All calls are pinned to that window handle, which is checked again after the answer, together with its title (except for play and pause, where the next song changes it). Only controls whose name matches exactly are used; several matches are refused, and the lookup is repeated after the answer.
- **No typing into command lines.** Clicking and typing are refused in terminals, PowerShell, the registry editor, the "Run" box and the pet itself, because text there is a command (MASTER_PROMPT 13: no generic remote shell). This is a deny list and **not airtight**: a terminal inside an editor such as VS Code is not recognised, so the confirmation stays the real protection.
- **Text fields.** `type` sets the value through UI Automation (`winapp ui set-value`). Password fields are refused, also when winapp cannot tell. If the field already has text, the dialog says that it will be replaced; if it changes during the question, nothing is written. "Done" is reported only when the field (or the player) shows the new state.
- **Screenshots** of one window go to `Pictures\pet-agent` and are shown in the panel. They are not uploaded.
- **winapp is part of the setup** (since 2026-12-31, owner request; before, the user installed it with WinGet). The files come unchanged and signed by Microsoft from the npm package `@microsoft/winappcli`, pinned to one version and checked by the lockfile hash. Only that copy next to the app is run, without a shell, with a timeout and with winapp's telemetry switched off (`WINAPP_CLI_TELEMETRY_OPTOUT=1`). winapp's DevTools libraries are left out; the pet does not need them.
- **Fixed sentences, no AI yet.** `pc-control.ts` maps German and English sentences to actions. If one part is not understood, nothing runs.
- **Off by default**, local to the device; only the `panel` window has the permission.

## Alternatives

- openSkydive or another computer-use agent: a second AI agent decides what to do; harder to confirm and limit.
- UI Automation directly from Rust: no extra install, but much more code; an option if winapp's preview status becomes a problem.
- Windows media session API for play/pause: independent of button names, but covers only media. A good fallback if Spotify's button names turn out to be unreliable.
- Confirmation in the panel: nicer, but the WebView could confirm its own request.

## Consequences

- The dialog texts (German, English) live in Rust instead of `packages/i18n`, because they must match the action that runs.
- Spotify's button names are matched from a list of German and English names that is **unverified** against the real app; other display languages do not work.
- Finding the target reads window titles and control names before the question; it changes nothing. For `type` it also reads the field.
- Rich text editors of some apps cannot be filled this way, and there is no Enter key, so a chat message can be written but not sent by typing.
- Programs running as administrator cannot be operated by a normal app (Windows UIPI).
- Actions are not written to the audit log. Before the chat or a server may trigger actions, MASTER_PROMPT 13 applies: signed, single-use, expiring instructions, the device permission `action.execute_approved_task`, audit entries and the kill switch.
- winapp is a preview; CI opens, fills, photographs and clicks Notepad with the bundled version on Windows. New versions arrive with new versions of the app.
- The installer grows by winapp (about 70 MB installed, x64 only). Before a public release, the notices of the libraries inside winapp (.NET, Skia, HarfBuzz) must be added; its package only carries its own MIT license, which is installed with it.
