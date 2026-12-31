# 0034 Chat replies with the ChatGPT plan on the user's PC

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

The staging deployment has no worker and no paid AI provider, so the pet could not answer in the chat. The owner decided that the replies come from the owner's own ChatGPT plan through the Windows PC. ADR 0029 already signs in to ChatGPT there; tokens stay in Rust and in the OS credential store.

OpenAI's rules (checked 2026-12-31, see ADR 0029): requests come from the user's local runtime, from the user's own activity or from background processes the user expressly allowed; tokens are stored only locally; no pooling. Whether a local app together with our hosted web app still counts as "locally hosted" is not clearly answered.

## Decision

- **New provider mode `desktop`** in `ai_settings`. A `chat.reply` task of such a user is left alone by the worker and claimed by the user's desktop app (`app_desktop_claim`), whether it was written on the PC, the web or the phone.
- **The PC only carries text.** `POST /chat/replies/claim` returns the finished prompt (same builder as the worker); the desktop asks ChatGPT with one Rust command (`ai_chat`, text in, text out, no tools) and posts the answer back. The server applies the same output filter, memory rules and AI marker as for every other reply. No ChatGPT token ever reaches the server.
- **Who may claim:** the signed-in user with one of their own active devices. One task per user at a time, a lease of 180 seconds, desktop deadline 150 seconds. A PC that goes off mid-answer loses the lease and the message is handed out again. Messages older than 24 hours are not answered any more.
- **Consent:** one switch in the desktop app names what goes to OpenAI and that it also happens in the background and for messages from other devices. It gives `ai_processing`, `third_country_transfer` and `background_execution`. The mode ends when one of them is withdrawn, and the consents end with the mode, because they were given for OpenAI and not for another provider.
- **Off in production.** The API refuses the mode when `environment` is `production`. The registry entry `openai_siwc` stays `requires_partner_approval`. **Before a release** OpenAI's interest form must be answered.
- The kill switches (user and system) and disabled providers apply as for every reply.
- Check-ins on the pet's own initiative are skipped in this mode; they are not a reply to the user.

## Alternatives

- Worker with OpenRouter: works without the PC, but costs extra; stays available as the default mode.
- Personal Runner (ADR 0009): needs a second program, and its registry blocks subscriptions.
- Asking ChatGPT directly from the desktop chat: no answers for web and phone, and a second prompt and filter to maintain.

## Consequences

- Replies come only while the desktop app runs and is signed in to ChatGPT. The chat says so while a reply is open.
- Usage counts towards the ChatGPT plan; `agent_runs` stores the run without tokens or costs.
- The user could change the answer on the PC. It only reaches the user's own chat and passes the output filter.
- Not tested with a real ChatGPT account until the owner tries it.
