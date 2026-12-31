# 0029 ChatGPT plan on the desktop: free sentences for PC control

- Status: Accepted (prototype)
- Date: 2026-12-31

## Context

The owner wants the pet to understand free sentences ("open Paint and draw a circle") with the owner's own ChatGPT subscription instead of an API key. ADR 0026 kept "Sign in with ChatGPT" (SIWC) a concept, because it looked partner-only.

Checked again on 2026-12-31:

- [ChatGPT plan usage for open-source and locally hosted apps](https://developers.openai.com/siwc/token-sharing-open-source) needs **no** partner approval, client secret or API key: the app starts with `client_id=dynamic_agent_client`, and the user's sign-in issues a client id for this user. Paid or remotely hosted apps still go through the interest form.
- [Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) (effective 2026-11-04): tokens stored only locally, requests from the user's local runtime and from their own activity, no pooling, no charge for it, no general-purpose API for other tools.
- [Limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations): Responses API with `store: false` and `stream: true`; no native computer use tool.

MASTER_PROMPT 11.5 requires approval "for every use hosted by us". A request that goes from the user's PC straight to OpenAI is not hosted by us.

## Decision

- **Where:** only in the desktop app, on the user's PC, without PetOS account or server. The registry entry `openai_siwc` stays `requires_partner_approval`: worker, runner and any hosted or paid use remain off.
- **Before a release:** this is a prototype for the owner. Whether a distributed pet-agent with paid plans counts as a "paid app" is OpenAI's call; the interest form must be answered first.
- **Sign-in in Rust** (`chatgpt.rs`): system browser, PKCE, `state`, `nonce`, loopback callback on `127.0.0.1` with a free port, ID token checked against OpenAI's keys. The issued client id is reused; another account needs an explicit choice. Signing out revokes the refresh token.
- **Tokens never reach the WebView.** They are in the OS credential store under `chatgpt.*`, which the WebView's `secret_*` commands refuse. All requests are made in Rust, only to `auth.openai.com` and `api.openai.com`, without redirects.
- **One step at a time** (`pet_task.rs`): ChatGPT names the next step as JSON from a closed list; Rust runs it through the same code as a typed sentence and reports the result back. **Every step still needs the native confirmation of ADR 0028**, unless the user chose a looser level (ADR 0032). A "no" ends the whole task. At most 20 steps, 4 failures in a row, a stop button.
- **Seeing:** `look` sends a picture of one window and the names of its controls to OpenAI. The dialog says so each time. The picture is deleted from the disk right away.
- **Mouse:** `draw` moves the mouse with the button held (`SendInput`). This lifts the "no coordinates" rule of ADR 0028 in one place: only inside a window that was looked at and has not moved since, never in terminals, the Explorer or the pet itself. It stops when something covers the place, another window comes to the front or the user moves the mouse. The dialog quotes ChatGPT's description, marked as ChatGPT's words.
- **Simple sentences stay local.** If the fixed rules understand a sentence, ChatGPT is not asked. Exception: writing, because "write a poem" must not type "a poem".

## Alternatives

- OpenAI API key: works, but costs extra per use; the owner has a subscription.
- Codex app-server: brings its own shell and file tools, which we would have to take away again.
- `winapp ui drag`: straight lines only. `winapp ui pen`: free paths, but not every program accepts pen input.
- Function tools instead of JSON: this route has special rules for tools; one JSON object is enough here. If the JSON schema is refused, the request is repeated without it.

## Consequences

- Instructions hidden in a window or web page can mislead ChatGPT. The instructions tell it to ignore them, but the real protection is the confirmation before each step.
- Many confirmations for longer tasks. Approving several steps at once would weaken this protection and needs its own decision. Update: ADR 0032.
- Drawing cannot be checked by the pet; ChatGPT may look again.
- The sign-in against OpenAI and the quality of the steps are only tested with a stand-in server until the owner signs in.
- Moving this into chat or to other devices needs MASTER_PROMPT 13 in full (signed single-use instructions, audit, kill switch).
