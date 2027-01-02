# 0041 PC tasks ask back, and stand folded in the conversation

- Status: Accepted (prototype)
- Date: 2027-01-02

## Context

The owner reported two things. When the pet cannot go on with a task on the PC, nothing comes: no question, no explanation. And on the web the task stands in a card below the chat instead of in it, where it should unfold.

After four failed steps in a row the task ended without a word, and after 20 steps or unreadable answers with a fixed sentence. ChatGPT had no way to say "I need to know something"; it could only end the task. The reason of a failed step stood in the list of steps only.

## Decision

- **A step "ask".** ChatGPT ends the task with a question when it needs to know something, when only the user can do something (a sign-in, a password), or when it is stuck.
- **Never without a word.** After too many failed steps, too many steps or unreadable answers, ChatGPT is asked once more, only for a question to the user. No step can follow from that answer. If there is none, the reason of the last step stands in sight.
- **A no stays a no.** After a refused or unanswered confirmation the task ends as before; ChatGPT must not ask in another way.
- **The answer is a normal message.** The task is over while it waits, so the PC is free and nothing times out. The next task gets the question as its context (ADR 0037) and goes on with it. If the pet decides about messages, it sees the open question and hands the answer over. If not, the next message within 30 minutes goes straight to the PC, except one that the crisis check recognises.
- **No migration.** Such a command ends as `completed` with `failure = 'needs_input'` and the question as its `message`. Older web apps show the question as last words.
- **In the conversation.** Each task stands after the message it came from, as one line that unfolds to the steps. Questions, last words, reasons, yes/no and stop are never inside the fold. Web and desktop share the view (`packages/chat-ui/src/pc.tsx`). On the web all commands of the conversation stay in place, also after a reload; the desktop panel keeps the last 12 tasks of this session.

## Alternatives

- Keep the task open until the answer comes: the PC would stay blocked, and the lease and the picture of the window would be stale by then.
- Guess from a question mark in the last words: wrong too often.

## Consequences

- One more request to ChatGPT for a task that got stuck.
- The instructions now allow ChatGPT to go on with an earlier task if the wish answers its question. Results in the context can hold text from windows; they stay marked as information, and the level of trust applies to every step.
- The desktop needs a new installer. With an older one the web already shows tasks in place, but they end as before.
- The phone app still shows no PC tasks, and the desktop panel does not show tasks given on the web.
