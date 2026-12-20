# Phase 11 – Subscription integrations and Pet Pods (concept)

Plan 30: SIWC only after checking access and, for hosted use, OpenAI's approval; Claude subscriptions only after written approval from Anthropic; Managed Pet Pods only after provider approval. ADR 0026.

## P11-01 Access check

- **Description:** read the SIWC and Claude Code legal pages again (2026-12-20) and record the result in `docs/SUBSCRIPTION_INTEGRATIONS.md` and `docs/PROVIDER_COMPLIANCE.md`.
- **Status:** done. SIWC: partner-only, blocked on OpenAI. Claude subscriptions: not allowed as a product backend.

## P11-02 SIWC in the runner

- **Description:** official sign-in flow on the runner, tokens only there, consent for background use, no paid gate.
- **Status:** blocked (needs OpenAI partner approval; owner sends the interest form).

## P11-03 Claude subscriptions

- **Status:** not planned; disabled unless Anthropic approves this use in writing.

## P11-04 Managed Pet Pods

- **Description:** concept in `docs/PET_PODS.md`.
- **Status:** concept done; build blocked on provider approval and an owner decision.
