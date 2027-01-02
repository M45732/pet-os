# 0042 A suggestion for the next message, and a chat that fits the phone

- Status: Accepted
- Date: 2027-01-02

## Context

The owner wants a follow-up suggestion as in ChatGPT, taken over with space or Tab, and reported that the input at the bottom is sometimes hidden on the phone. In the web app the chat had a height of its own below the title, so the input could end up behind the bottom bar; and a phone's keyboard covers a page without making it smaller.

## Decision

- **The pet writes the suggestion with its reply** as a tag `[[suggest: …]]`, like the memory tag. That costs no extra request and works with every way to write replies. The server takes the tag off, checks it (length, output filter, crisis words, secrets) and stores it with the message (`chat_messages.suggestion`), so it expires and is exported and deleted with it.
- **Taking over is not sending.** Tab or space in the empty input, or a tap, puts the words into the input; the user sends them. No words of a model reach the PC without that step (ADR 0036). The model is told never to suggest buying, sending, deleting or accepting, nor anything that holds the user back.
- **Only right after the reply it came with:** not while a reply is open, not after a PC task that came later.
- **The phone layout of the web chat** fills the screen above the bottom bar, or above the keyboard (`visualViewport`), and only the messages scroll. The native app takes the height of its title bar into account.

## Alternatives

- A second request for suggestions: costs quota of the user's plan for every reply.
- Several buttons below the reply: the owner asked for one inside the input.

## Consequences

- A migration (`20270102140000`). Without it the new web app works, but shows no suggestions.
- Tab in the empty input takes the suggestion over first; the next Tab moves on.
- No suggestions for answers to questions of a PC task (ADR 0041) and in the small field at the pet.
