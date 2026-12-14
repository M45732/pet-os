# AI provider architecture

Three independent axes (MASTER_PROMPT 11.1). The policy registry decides which combinations are allowed; default is deny.

## Axes

| Axis         | Values                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| Runtime mode | `managed_cloud`, `personal_local`, `personal_remote`, `self_hosted`                                    |
| Auth type    | `managed_api`, `user_api_key`, `official_subscription_oauth`, `local_inference`                        |
| Provider     | via adapters: OpenRouter, OpenAI API, Anthropic API, OpenAI SIWC, Ollama, LM Studio, OpenAI-compatible |

## Adapter contract (`packages/ai-providers`, phase 5)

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

Typed files in the repo (`packages/ai-providers/registry/*.ts`), validated by Zod at build and at startup. Per provider: allowed runtime modes and auth types, background execution and required consent, commercial use, credential storage rules, features and limits, required user consents, sources with last-check date, feature flags, release status (`approved`, `restricted`, `requires_partner_approval`, `experimental`, `disabled`).

- Runtime override can only **tighten** (disable a provider), never enable.
- CI test: staging and production configs activate only `approved` (or explicitly allowed `restricted`) providers.

Initial entries (status per `docs/PROVIDER_COMPLIANCE.md`):

| Provider                               | Status                              | Runtime modes                                | Auth types                          |
| -------------------------------------- | ----------------------------------- | -------------------------------------------- | ----------------------------------- |
| OpenRouter                             | approved (after terms check)        | managed_cloud, personal_* , self_hosted      | managed_api, user_api_key           |
| OpenAI API                             | approved (after terms check)        | all                                          | user_api_key (managed_api optional) |
| Anthropic API                          | approved (after terms check)        | all                                          | user_api_key (managed_api optional) |
| Ollama / LM Studio / OpenAI-compatible | experimental                        | personal_local, personal_remote, self_hosted | local_inference                     |
| OpenAI SIWC                            | requires_partner_approval, flag off | personal_local, personal_remote only         | official_subscription_oauth         |
| Claude subscriptions                   | disabled                            | –                                            | –                                   |

## What a runtime switch never changes

Identity, personality, memories, growth and life state stay on the server. A runtime receives the minimal context for one task and returns validated, signed results.
