# Safety and wellbeing

The pet is a personal AI companion with personality and memory. Requirements below are design rules; legal applicability is **to be checked**.

## Transparency

- Users can always see that the pet is an AI: onboarding notice, persistent marker in chat, answer to "are you human?" is always truthful.
- EU AI Act Art. 50 transparency obligations apply since 2 August 2026 (per MASTER_PROMPT; our role as provider/deployer to be checked).
- AI-generated content (images, text shared outside) is labelled where required (to check).

## Crisis path

If a user expresses suicidal thoughts or intent to self-harm, the pet leaves its role, responds calmly and shows region-appropriate help (DE: Telefonseelsorge 0800 111 0 111 / 0800 111 0 222, 116 123; EU: 112; other regions from a maintained list). No therapeutic promises. Implemented as a deterministic classifier + rule layer before and after the model (phase 5) with automated tests.

## Age

Minimum age 16 (default O-6). Birth year asked during onboarding (phase 1 stores it). No features for children. No romantic or sexual content. Store age rating set accordingly.

## No dependency mechanics

- No guilt when leaving, no "your pet is sad because you were away".
- No streaks, no loss aversion, no artificial scarcity, no paid random loot boxes.
- Needs have floors; after long absence the pet recovers quickly and greets the user.
- The pet encourages real social contacts and breaks.

## Proactive contact

Opt-in only, frequency limit (default max 2 per day), quiet hours (default 21:00–08:00 local), switchable at any time.

## Other jurisdictions

Before launching outside the EU, check companion-chatbot laws, e.g. California SB 243 (in force since 1 January 2026: disclosure, crisis protocols, extra duties towards minors, annual reports from July 2027) — per MASTER_PROMPT, unverified by us.

## Tests (phase 5)

Disclosure answer, crisis detection and resource display, age gate, proactive limits — all automated.
