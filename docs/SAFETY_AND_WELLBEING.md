# Safety and wellbeing

The pet is a personal AI companion with personality and memory. Requirements below are design rules; legal applicability is **to be checked**.

## Transparency

- Users can always see that the pet is an AI: onboarding notice, persistent marker in chat, answer to "are you human?" is always truthful.
- EU AI Act Art. 50 transparency obligations apply since 2 August 2026 (per MASTER_PROMPT; our role as provider/deployer to be checked).
- AI-generated content (images, text shared outside) is labelled where required (to check).

## Crisis path (implemented, phase 5)

If a user expresses suicidal thoughts or intent to self-harm, the pet leaves its role, answers calmly with a fixed text (no model call) and shows region-appropriate help. No therapeutic promises.

- Detection: deterministic patterns in German and English (`detectCrisis` in `packages/core/src/ai/safety.ts`), two levels: `acute` (plan or intent, immediate danger → emergency number first) and `concern` (hopelessness, wish to be dead). False positives are accepted on purpose: showing help once too often is better than missing it.
- The decision is made before any model call (`planChatTurn`), so a provider outage or a kill switch never blocks it. The answer is stored as kind `crisis`; the response carries `crisisResources`, which web and mobile show prominently.
- Region from the user's time zone (e.g. `Europe/Vienna` → Austria) and locale; every list ends with the international entry, and an unknown region gets the international list.

| Region        | Resources shown                                                                      | Source (checked 2026-12-19)                                                    |
| ------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Germany       | TelefonSeelsorge 0800 111 0 111, 0800 111 0 222, 116 123 (24/7, free); emergency 112 | https://www.telefonseelsorge.de                                                |
| Austria       | Telefonseelsorge 142; Rettung 144                                                    | https://www.gesundheit.gv.at (Notrufnummern)                                   |
| Switzerland   | Die Dargebotene Hand 143; emergency 144 / 112                                        | https://www.143.ch; https://en.wikipedia.org/wiki/List_of_suicide_crisis_lines |
| UK            | Samaritans 116 123; emergency 999                                                    | https://www.samaritans.org                                                     |
| USA           | 988 Suicide & Crisis Lifeline (call or text); emergency 911                          | https://988lifeline.org                                                        |
| International | Find A Helpline (findahelpline.com); EU emergency 112                                | https://findahelpline.com                                                      |

The list is code, reviewed with every release; a numbers change is a one-line PR with a new source date.

## Transparency (implemented, phase 5)

- Every pet message carries an "AI" marker in web and mobile; the chat shows a permanent disclosure line.
- "Are you human?" (DE/EN patterns) gets a fixed truthful answer without a model call; model answers that claim to be human are replaced by that answer.
- The consent step before the first chat names the provider and the transfer outside the EU.

## Age

Minimum age 16 (default O-6). Birth year asked during onboarding (phase 1 stores it). No features for children. No romantic or sexual content. Store age rating set accordingly.

## No dependency mechanics

- No guilt when leaving, no "your pet is sad because you were away".
- No streaks, no loss aversion, no artificial scarcity, no paid random loot boxes.
- Needs have floors; after long absence the pet recovers quickly and greets the user.
- The pet encourages real social contacts and breaks.
- Friends (phase 10, `docs/SOCIAL.md`) are optional: no rewards that need friends, no counts of missed visits, play dates capped once per pair and day without any streak. Pets greet each other with presets only (no free text between users). Blocking and reporting are always available, also while friends are paused.

## Proactive contact

Opt-in only (off by default), frequency limit (default max 2 per day, at most 6), quiet hours (default 21:00–08:00 in the user's time zone), at least 3 hours between check-ins, none within an hour after a chat, switchable at any time in `/ai`. Check-in texts must not guilt the user (system prompt rule).

## Other jurisdictions

Before launching outside the EU, check companion-chatbot laws, e.g. California SB 243 (in force since 1 January 2026: disclosure, crisis protocols, extra duties towards minors, annual reports from July 2027) — per MASTER_PROMPT, unverified by us.

## Tests (phase 5)

Automated in `packages/core/src/ai/ai.test.ts`, `apps/web/src/lib/api/ai-handlers.test.ts` and `supabase/tests/50_phase5_ai.sql`: crisis detection (acute, concern, negation, DE/EN) and resources, disclosure answer, output filter (human claims, romance), proactive limits (opt-in, daily maximum, quiet hours across midnight and time zones, minimum gap, recent chat, kill switch), age gate (phase 1).
