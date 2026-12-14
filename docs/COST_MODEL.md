# Cost model (base, phase 0)

Status: structure and assumptions only. **No prices are filled in until checked with source and date** (MASTER_PROMPT 0.4). Expanded in phase 5 with provider costs.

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

|                                                    | 100 | 1,000 | 10,000 | 100,000 |
| -------------------------------------------------- | --- | ----- | ------ | ------- |
| registered users                                   | 100 | 1,000 | 10,000 | 100,000 |
| active users (assumption: 30 % monthly)            | 30  | 300   | 3,000  | 30,000  |
| connected devices (assumption: 2 per active)       | 60  | 600   | 6,000  | 60,000  |
| runners (assumption: 5 % of active)                | 2   | 15    | 150    | 1,500   |
| concurrent agent tasks (assumption: 1 % of active) | 1   | 3     | 30     | 300     |
| AI cost/month                                      | tbd | tbd   | tbd    | tbd     |
| infra cost/month                                   | tbd | tbd   | tbd    | tbd     |

## Assumptions to validate

- Life engine runs without AI (0 tokens for daily activity).
- Realtime: one private channel per active device.
- Managed AI share vs BYOK/runner share per tier.

## Provider cost comparison

Section to be filled in phase 5 with OpenRouter, OpenAI, Anthropic list prices (source + date per line).
