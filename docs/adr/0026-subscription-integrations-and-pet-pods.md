# ADR 0026: Subscription integrations and Managed Pet Pods stay concepts

Status: Accepted (phase 11, concept only)

Date: 2026-12-20

## Context

Plan 30, phase 11 allows SIWC only after checking access and, for hosted use, OpenAI's approval; Claude subscriptions only after Anthropic's written approval; Managed Pet Pods only after provider approval. The checks of 2026-12-20 (`docs/SUBSCRIPTION_INTEGRATIONS.md`) show: SIWC is open only to a select group of commercial partners; Anthropic does not allow third parties to route requests through subscription credentials or to store Claude.ai tokens.

## Decision

- No code for SIWC or Claude subscriptions. Registry entries stay `requires_partner_approval` and `disabled`; the existing core test keeps them out of every allowed combination.
- If approval comes, subscriptions run only in the Personal Runner, with tokens kept on the runner, the official sign-in flow, separate consent for background use and no paid gate.
- Managed Pet Pods are documented (`docs/PET_PODS.md`) but not built. Without subscriptions they add little over the managed worker; with subscriptions they are not user-controlled runtimes.

## Consequences

- Users who want their own model use BYOK API keys or local inference through the runner.
- Switching anything on needs written approval on file, a new ADR, registry changes in the same PR, and an owner check on staging first.
