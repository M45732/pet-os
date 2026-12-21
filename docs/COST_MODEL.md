# Cost model

Status: phase 0 structure, AI costs added in phase 5. **Only prices with source and date are filled in** (MASTER_PROMPT 0.4).

## Drivers

| Driver     | Depends on                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| AI tokens  | active users × AI interactions/day × tokens/interaction × price/model; zero for BYOK, local inference, runner |
| Supabase   | DB size, egress, Realtime concurrent connections and messages, MAU for Auth                                   |
| Vercel     | function invocations, active CPU, data transfer, seats                                                        |
| Railway    | worker vCPU/RAM hours, egress                                                                                 |
| Expo EAS   | builds per month, updates                                                                                     |
| Monitoring | events/month                                                                                                  |
| Stores     | Apple Developer Program (annual), Google Play (one-time), store commissions                                   |

## Scenarios

|                                                    | 100     | 1,000    | 10,000    | 100,000     |
| -------------------------------------------------- | ------- | -------- | --------- | ----------- |
| registered users                                   | 100     | 1,000    | 10,000    | 100,000     |
| active users (assumption: 30 % monthly)            | 30      | 300      | 3,000     | 30,000      |
| connected devices (assumption: 2 per active)       | 60      | 600      | 6,000     | 60,000      |
| runners (assumption: 5 % of active)                | 2       | 15       | 150       | 1,500       |
| concurrent agent tasks (assumption: 1 % of active) | 1       | 3        | 30        | 300         |
| managed AI cost/month (see below)                  | ≈ 3 USD | ≈ 28 USD | ≈ 280 USD | ≈ 2,800 USD |
| infra cost/month                                   | tbd     | tbd      | tbd       | tbd         |

## Assumptions to validate

- Life engine runs without AI (0 tokens for daily activity).
- Realtime: one private channel per active device.
- Managed AI share vs BYOK/runner share per tier.

## Provider cost comparison (phase 5)

| Provider / model                | Input per 1M tokens | Output per 1M tokens | Source (checked)                                                     |
| ------------------------------- | ------------------- | -------------------- | -------------------------------------------------------------------- |
| OpenAI `gpt-4o-mini` (direct)   | 0.15 USD            | 0.60 USD             | https://openai.com/api/pricing (2026-12-19)                          |
| OpenAI `gpt-6-luna` (direct)    | 0.10 USD            | 0.50 USD             | https://openai.com/api/pricing (2026-12-19)                          |
| OpenRouter `openai/gpt-4o-mini` | per model page      | per model page       | to check on https://openrouter.ai/openai/gpt-4o-mini before launch   |
| Anthropic `claude-haiku-5-5`    | not checked         | not checked          | to check on https://www.anthropic.com/pricing (BYOK only, user-paid) |

The managed default is `openai/gpt-4o-mini` via OpenRouter with the direct OpenAI list price as configured price (`AI_MANAGED_PRICE_IN_PER_MTOK=0.15`, `AI_MANAGED_PRICE_OUT_PER_MTOK=0.60`). The worker records `max(computed, reported)` cost, so a higher OpenRouter price shows up in the budget at once. OpenRouter fees on credit purchases are not included; check them before launch.

### Per-user estimate (assumptions)

- One chat reply: about 1,500 input tokens (system prompt, personality, memories, 16 messages) and 150 output tokens → 0.000225 + 0.00009 = **≈ 0.0003 USD**.
- Active user: 10 replies per day → ≈ 0.003 USD/day, **≈ 0.095 USD/month**, well inside the default limits (0.05 USD/day, 1 USD/month).
- Proactive check-ins (max 2/day) add at most 20 %.
- Scenario row above: active users × 0.095 USD, rounded; BYOK users cost 0.

Hard limits per user stop runaway cost: the default daily limit allows ≈ 160 replies.
