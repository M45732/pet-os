# 0035 MCP servers on the desktop

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

The owner wants the pet to use MCP servers: it should look for local ones and offer to add them, like the ChatGPT app does. ADR 0019 has an MCP client in the worker, for servers the operator configures. That one cannot reach programs on the user's PC.

Most local servers are programs that another app starts and talks to over stdin and stdout. Each app keeps its list in a settings file: [ChatGPT and Codex share `~/.codex/config.toml`](https://learn.chatgpt.com/docs/extend/mcp), the others use JSON files.

## Decision

- **Only in the desktop app, in Rust**, as part of PC control and only together with ChatGPT (ADR 0029), which chooses the tools. The chat reply itself (ADR 0034) gets no MCP tools; a chat message handed over to the PC does (ADR 0036).
- **Search** (`mcp_scan.rs`): reads the user-wide settings of ChatGPT / Codex, Claude, Claude Code, Cursor, VS Code and Windsurf when the panel shows PC control. It changes nothing and starts nothing. Entries switched off there are left out. The WebView gets names and sources only, never arguments or variables, which may hold secrets.
- **One native yes per server.** The dialog shows the whole command and the names of its variables; a command that is too long or has deceptive characters is refused. The WebView can only name an id that Rust found. The id is a hash of name, command, arguments, variables and folder, so **a changed entry is a new server and off**. The yes is kept under `pc-control:mcp.<id>`, a key the WebView's commands refuse.
- **The levels of trust (ADR 0032) apply to every tool call.** At `critical`, a tool runs without a question only if the server marks it as read-only, its name has no critical word, and server and tool do not sound like banking or passwords. The question shows the full input (at most 1,500 characters).
- **Commands from the web** (ADR 0031) may use the servers allowed at the PC (owner decision, 2026-12-31; the first version left them out). Everything of ADR 0031 applies: the PC is on, control from the web is switched on, the browser is allowed, the level counts unchanged, questions are answered in the browser. **A server can be allowed at the PC only**, because that yes starts a program.
- **Limits that no level lifts:** tools whose names say that they run commands or program code are not offered (MASTER_PROMPT 13), like terminals in ADR 0028.
- **Life of a server:** started for a task when needed, ended with it. On Windows a job object also ends its child processes. Programs are looked up in `PATH` only, never in the current folder.
- **Foreign text:** descriptions and answers are marked as information for ChatGPT and shortened (8,000 characters per answer, 40 tools per server, 40,000 characters for all tools). Unlike ADR 0019, ChatGPT sees the descriptions: without them it cannot use unknown servers, and the user has already let this program run.
- **Own small client** as in ADR 0019: `initialize` with version 2025-11-25, which servers of the 2026-07-28 version still accept by default; servers that refuse it are asked in the new way.

## Alternatives

- Take over all found servers at once: less work, but starts programs the user did not think about.
- Rust SDK (`rmcp`): complete, but brings an async runtime and much more than the three calls we need.
- Codex app-server: would bring its own shell and file tools (see ADR 0029).
- Pin the tool list and ask again when it changes: a changed server already runs with the user's rights, so this protects little and asks often.

## Consequences

- An allowed server is a program with all rights of the user. The levels limit what ChatGPT does with it, not what the server does by itself. `npx -y name` may fetch a newer version of it at any time without a new question.
- "Read-only" is the server's own word. A reading tool can still send its input somewhere, for example as a web address; at `critical` that happens without a question.
- The list of names that run commands is not complete.
- Descriptions and answers of tools go to OpenAI and count towards the ChatGPT plan. The dialog says so.
- From the web, our server stores the names of server and tool as steps, the open question with the input of the tool, and ChatGPT's last message, which may quote what a tool said (30 days, like all commands). The answers of the tools themselves go from the PC to OpenAI only.
- At `full`, whoever uses an allowed browser can also read and change what the allowed servers reach, without a question.
- Not supported yet: servers at an address (also local ones), sign-in with OAuth, typed secrets (`${input:…}`), variable files, project-wide settings, pictures in answers, and servers that want to ask the user something.
- After a start of the app, the first task for ChatGPT waits until the allowed servers have started.
- The settings paths of the other apps are partly from third-party reports (Claude from the Windows Store) and can change.
