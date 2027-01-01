# 0038 Conversations, and assistant-ui in all apps

- Status: Accepted
- Date: 2027-01-01

## Context

The chat was one endless history with an input. The owner asked for more options and whether we use assistant-ui. We did not: web, desktop and mobile each had their own chat view. The owner then chose assistant-ui for all three, including the mobile app.

## Decision

- **assistant-ui only draws and handles input.** It runs on its external store runtime; the server's history stays the truth, and its cloud, tools and model adapters are not used. `packages/chat-ui` holds what the apps share: the sync with the server, the runtime hook (`usePetChat`) and one thread for web and desktop. Mobile draws the same runtime with the React Native primitives.
- **Exact versions.** assistant-ui is 0.x and breaks between minors, so the catalog pins it without a range.
- **Plain text stays.** Replies are not rendered as Markdown: a picture or a link in a reply could carry data of the user to a stranger's server.
- **The runtime is never "running".** A reply can wait for hours until the PC is on, and the input must take messages and PC tasks meanwhile (ADR 0036). "Thinks …" and "Stop" come from the server's state instead.
- **Conversations are rows** (`chat_conversations`, `chat_messages.conversation_id`). One per pet is active, the one opened last, on every device: the pet is one being with one body at a time. Writing into a conversation makes it the active one. There is never more than one empty conversation.
- **A new conversation starts without the old one:** neither its messages nor its PC tasks reach the model. Each PC task remembers the conversation it was given in (`pc_commands.conversation_id`, and in the PC's memory); for tasks from before this change the time decides. A message that the pet hands over later keeps the conversation it was said in, even if another one is open by then; the PC then gets no messages with it, only the tasks of its own conversation. Memories stay; they belong to the pet.
- **Edit** replaces a message and deletes everything after it. There are no branches. **Regenerate** works for the last message only, not while a reply is open, not for crisis help or the AI disclosure, and not for a message that went to the PC, because it could run twice. **Stop** cancels the open replies with the existing endpoint for tasks.
- **Delete** removes the conversation with its messages for good, after a question in the page.
- Titles are the beginning of the first message. No model call is spent on them.

## Alternatives

- Keep and extend three views of our own: no dependency, but editing, copying, thread list and keyboard handling three times.
- AI SDK or assistant-ui's own runtimes: they stream from a model endpoint; our replies come from a queue, a worker, a runner or the user's PC.
- A conversation per device: two devices would then show two different chats of the same pet.

## Consequences

- About 80 more packages in the lockfile, and a larger bundle. Updates of assistant-ui are deliberate and need a look at all three apps.
- The migration must run before the new web app is used: the old API works with the new database, not the other way round.
- An older desktop or mobile app keeps working and shows the active conversation without the new controls.
- Copying on the phone needs a native module (`expo-clipboard`), so a new app build.
- The title outlives an expired first message until the conversation itself has expired (12 months after its last message).
