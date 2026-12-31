# 0036 One input for the chat and PC tasks

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

The chat (ADR 0034), the command line for this PC (ADR 0028, 0029) and the page "PC" in the web app (ADR 0031) each had an input of their own. The owner asked to join them, to use MCP servers (ADR 0035) from there too, and to write to the pet in a small text field right at the pet.

Risks to keep in mind: a chat reply is written by a model that also reads stored memories, and the chat works from clients that must not control the PC without the user's permission.

## Decision

- **One input, two ways.** Fixed sentences ("open Paint") go straight to the PC. Everything else is a chat message (`routeText` in `packages/core/src/pc/route.ts`, no AI). Without PC control the input is only a chat; without a chat (signed out, no consent) it is only for the PC.
- **The pet only says "this is for the PC".** When the user's PC writes the chat replies and PC control is on there, the prompt has one more rule: a message that asks to act on the PC is answered with the tag `[[pc]]`. The server throws the model's text away, stores a fixed notice and marks the run with the tool `pc.task`.
- **Only the user's own words run.** The client that sent the message starts it, once, within five minutes, with the text the user typed. Nothing a model wrote becomes a task. From there on it is an ordinary task: same rules, level of trust, questions, MCP servers and stop.
- **The web keeps its gates.** The browser creates the same `pc_commands` as before: switched on at the PC, one native yes per browser, answers only from the sending browser.
- **By hand:** "Run on the PC" under the last own message, for the case that the pet took it for talk or that replies are not written on the PC.
- **At the pet:** one click opens a text field with the latest answer in the bubble, a double click still opens the panel. The pet window gets no new permission: it decides where a text goes and asks the panel, which alone may call `pc_run` and `ai_run`.
- **What is stored:** messages as before. A fixed sentence typed at the PC stays on the PC and is only shown in the panel; one from the web is in `pc_commands`. No new table or column: `agent_runs.tools` carries the mark.
- The page "PC" shows the PC, its state and the last commands, and leads to the chat.

## Alternatives

- Let the model write the task: understands "do it again in Paint", but memories or old messages could then decide what runs on the PC.
- Give the chat reply the PC tools directly: replies also run in the background for messages from other devices, without the questions and the browser permission.
- Only fixed rules, without the pet deciding: misses free wishes such as "how many files are in my downloads?".
- A switch between chat and PC: two inputs again.

## Consequences

- A free wish costs one more ChatGPT request, and it must make sense by itself: earlier messages are not passed on.
- Crisis answers, the kill switch and the output filter come first, because the message goes through the chat.
- On the phone app (Expo) a wish only gets the notice; it has no PC control.
- An older API refuses the claim of a newer desktop app (unknown field), so the web app is deployed first.
