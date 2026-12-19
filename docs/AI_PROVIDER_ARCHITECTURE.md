# AI provider architecture

Three independent axes (MASTER_PROMPT 11.1). The policy registry decides which combinations are allowed; default is deny.

## Axes

| Axis         | Values                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| Runtime mode | `managed_cloud`, `personal_local`, `personal_remote`, `self_hosted`                                    |
| Auth type    | `managed_api`, `user_api_key`, `official_subscription_oauth`, `local_inference`                        |
| Provider     | via adapters: OpenRouter, OpenAI API, Anthropic API, OpenAI SIWC, Ollama, LM Studio, OpenAI-compatible |

## Adapter contract (`packages/agent/src/providers.ts`, phase 5)

```ts
interface ProviderAdapter {
  id: ProviderId;
  capabilities(model: string): {
    streaming: boolean;
    toolCalling: boolean;
    structuredOutput: boolean;
    contextTokens: number;
    vision: boolean;
  };
  pricing(model: string): { inputPerMTok: number; outputPerMTok: number; currency: 'USD' } | null; // null = user-paid / local
  generate(req: GenerateRequest, ctx: RunContext): AsyncIterable<GenerateChunk>;
}
```

`RunContext` is bound to one user, one pet, one task, a budget and an abort signal.

## Policy registry

Typed code in `packages/core/src/ai/registry.ts`, validated by Zod (`ProviderRegistrySchema`) in tests and at worker start. Per provider: allowed runtime modes and auth types, background execution and required consent, commercial use, credential storage rules, features and limits, required user consents, sources with last-check date, feature flags, release status (`approved`, `restricted`, `requires_partner_approval`, `experimental`, `disabled`).

- Runtime override can only **tighten** (disable a provider), never enable.
- CI test: staging and production configs activate only `approved` (or explicitly allowed `restricted`) providers.

Entries as implemented (2026-12-19; status reasons in `docs/PROVIDER_COMPLIANCE.md`):

| Provider                               | Status                              | Runtime modes                                | Auth types                  | Environments                   |
| -------------------------------------- | ----------------------------------- | -------------------------------------------- | --------------------------- | ------------------------------ |
| OpenRouter                             | approved                            | managed_cloud, personal_*, self_hosted       | managed_api, user_api_key   | all                            |
| OpenAI API                             | restricted (terms re-check pending) | managed_cloud, personal_*, self_hosted       | user_api_key                | development, test              |
| Anthropic API                          | restricted (terms re-check pending) | managed_cloud, personal_*, self_hosted       | user_api_key                | development, test              |
| Ollama / LM Studio / OpenAI-compatible | experimental                        | personal_local, personal_remote, self_hosted | local_inference             | development, test (runner, 5b) |
| OpenAI SIWC                            | requires_partner_approval, flag off | personal_local, personal_remote              | official_subscription_oauth | none                           |
| Claude subscriptions                   | disabled                            | –                                            | –                           | none                           |
| Stub (tests)                           | experimental                        | managed_cloud                                | managed_api                 | development, test              |

Environment configs (`ENVIRONMENT_PROVIDERS`): staging and production enable only `openrouter`. A unit test fails if a non-approved provider is enabled there. Runtime overrides (`system_disabled_providers`) can only disable.

## Adapters

- `createOpenAiCompatibleAdapter`: OpenRouter (`https://openrouter.ai/api/v1`) and OpenAI (`https://api.openai.com/v1`), `POST /chat/completions`, reads `usage.prompt_tokens`, `usage.completion_tokens` and, for OpenRouter, `usage.cost`.
- `createAnthropicAdapter`: `POST /v1/messages` with `anthropic-version: 2023-06-01`.
- `createStubAdapter`: deterministic answers for tests and local development, zero cost.
- Local and subscription providers have no server adapter: they will only run in the personal runner (Phase 5b).
- Errors never contain the key or the prompt; HTTP 408, 429 and 5xx count as retryable.

## What a runtime switch never changes

Identity, personality, memories, growth and life state stay on the server. A runtime receives the minimal context for one task and returns validated, signed results.
