# Subscription integrations (phase 11, concept)

Status: concept only for the runner and everything hosted; nothing of that is built or switched on. Exception since 2026-12-31: a prototype in the desktop app that runs only on the user's PC (ADR 0029, section 4). Plan 30, phase 11: SIWC only after checking the access requirements and, for hosted use, after OpenAI's approval; Claude subscriptions only after written approval from Anthropic. The registry entries `openai_siwc` (`requires_partner_approval`) and `claude_subscription` (`disabled`) stay as they are, and a core test keeps them out of every allowed combination (`packages/core/src/ai/registry.test.ts`).

## 1. Access check (2026-12-20)

### OpenAI "Sign in with ChatGPT" (SIWC)

Read on 2026-12-20: https://developers.openai.com/siwc, https://developers.openai.com/siwc/request-client-id, https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.

- SIWC is "currently offered to a select group of commercial partners"; others join a waitlist through the interest form.
- A client id needs the "OAuth apps" feature enabled for our OpenAI Platform organization, an owner or "OAuth apps → Manage" permission, exact callback URLs, review by OpenAI and then "Publish". Before publishing only members of our organization can sign in.
- One client per environment (staging stays unpublished, production published).
- Requests on a ChatGPT plan go through the Responses API with `store: false` and `stream: true`; no stored conversations, no background responses, no hosted tools (file search, code interpreter, hosted MCP). Our agent loop already sends the full context each time and runs its own tools, so it fits these limits.
- Rules from the plan snapshot (section 11.5) still apply: tokens only through the official flow, stored only on a runtime the user controls, no pooling, never behind a paid tier, background use only with consent, no children's data.

Result: **blocked on OpenAI.** We are not in the partner group, and pet-agent is a hosted, paid product. Owner action: fill in the interest form, describing that tokens stay in the Personal Runner (ADR 0009).

### Claude subscriptions

Read on 2026-12-20: https://code.claude.com/docs/en/legal-and-compliance.

- OAuth is for subscribers' ordinary use of Claude Code and Anthropic's own apps.
- Developers must use API keys. Third parties may not offer Claude.ai login, may not route requests through Free, Pro, Max or Ultra credentials on behalf of their users, and may not collect, store or intermediate Claude.ai credentials or session tokens.
- Products may preinstall or run the **unmodified** Claude Code binary under the Commercial Terms, if each end user signs in with their own credentials and the product does not pay for, resell or intermediate that usage. Names and logos may not be used in product or feature names.

Result: **stays disabled.** Using a subscription as the pet's AI backend is category 4 in `docs/PROVIDER_COMPLIANCE.md` and is not allowed. Running Claude Code inside a runner for a developer's own coding tasks (category 3) would be a different product feature, not the pet's backend; it needs an owner decision and Anthropic's written confirmation for this use case first. Users who want Claude today use an Anthropic API key (BYOK) once `anthropic_api` is approved.

## 2. Design, if approval comes (not built)

- **Where:** only in the Personal Runner (`personal_local`, `personal_remote`). The server never sees the token. The runner keeps it in the OS keychain or its encrypted state file, like API keys today.
- **Sign-in:** the runner opens the official flow on the user's own device (device code or local callback). No embedded web views, session cookies or browser automation.
- **Request path:** worker → signed task envelope → runner → provider. The runner reports usage (tokens, no content) as today; cost is shown as "covered by your plan".
- **Consent:** `ai_processing`, `third_country_transfer`, `background_execution`; the last one is asked separately before any scheduled or proactive run uses the plan.
- **No paid gate:** SIWC must work on the free pet-agent plan; `PLAN_CAPS` must not list it as a feature.
- **Switch-on steps:** written approval on file → registry status and sources updated in one PR with a new ADR → feature flag on for staging only → owner check → production.

## 3. Open owner decisions

- Send the SIWC interest form (needs our OpenAI Platform organization).
- Whether to ask Anthropic about any subscription use at all; default is no.

## 4. Desktop prototype (2026-12-31, ADR 0029)

A new check showed that ChatGPT plan usage in **open-source and locally hosted** apps needs no partner approval (https://developers.openai.com/siwc/token-sharing-open-source, terms effective 2026-11-04). The desktop app uses this path for PC control and, outside production, chat replies on the user's PC (ADR 0033): own sign-in, tokens in the OS credential store, requests straight from the PC to OpenAI. No server, runner or background use is involved, and it is not tied to a pet-agent plan.

Still open: before pet-agent is distributed with paid plans, the interest form must be answered, because OpenAI treats paid apps separately.
