# 0032 Levels of trust for PC control: always, critical, full

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

ADR 0028 and 0029 ask in a native dialog before every single step. The owner finds this too much and asked for a switch: "always confirm", "confirm critical" and "full access", also for the steps of ChatGPT. This is an explicit owner decision about MASTER_PROMPT 24.2 (confirmation for controlling devices), made for the owner's own PC.

## Decision

- **Three levels** (`trust.rs`): `always` asks before every step, `critical` before critical steps, `full` never. They count for typed sentences and for ChatGPT.
- **Default stays `always`.** One question switches it, so nobody gets a looser level by an update.
- **The level lives in Rust**, in the OS credential store under `pc-control:trust`. The `secret_*` commands of every version refuse the colon, so the WebView cannot have planted a value before an update either. Any stricter level counts at once, also in a running task. A looser one needs a yes in the native dialog, so a compromised WebView cannot switch the questions off. A missing or unreadable level means `always`.
- **What is critical is decided in Rust per step**, never by ChatGPT or the WebView:

| Step              | Critical when                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| Open              | the entry is an installer or uninstaller                                                                        |
| Click             | the name means deleting, sending, publishing, buying, paying, accepting, installing, or is a bare "OK" or "Yes" |
| Write             | existing text is replaced                                                                                       |
| Mouse             | the program is no known drawing program                                                                         |
| Any step          | the window title or program suggests banking, payment or passwords, or it is Settings, Task Manager or a setup  |
| Play, pause, look | only through the "any step" rule                                                                                |

- **Limits that no level lifts:** no clicking or typing in terminals, the registry editor, the "Run" box and the pet itself; no password fields; one task at a time; the Stop button; the checks that window and control are still the same.

## Alternatives

- Approve a whole plan once: ChatGPT decides step by step, so there is no plan to show.
- Let ChatGPT say what is critical: it can be misled by the text it reads.
- Ask before every unknown button: safer, but that is the constant asking the owner wants to be rid of.

## Consequences

- The lists know German and English words and are **not complete**. A button with an icon name, another language or an unusual text runs without a question at `critical`.
- From `critical` on, pictures of ordinary windows go to OpenAI without a question once ChatGPT is connected. The dialog and the panel say so.
- At `full`, instructions hidden in a web page can make ChatGPT do harm without anyone being asked. The dialog says so.
- Control from other devices must bring its own rule and must not loosen the level.
