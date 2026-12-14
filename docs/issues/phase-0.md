# Phase 0 – Research and architecture

### P0-01 Phase-0 documents

- **Goal:** all documents of MASTER_PROMPT 32 (phase 0) exist.
- **Description:** product, MVP, roadmap, architecture, stack, database, events, security, privacy, data flows, providers, compliance, safety, research.
- **Requirements:** external facts with source and date or "unverified"; English technical docs, DE+EN product docs.
- **Acceptance:** files exist; reviewed by owner in PR 1.
- **Dependencies:** – **Security:** no secrets in docs. **Tests:** markdown lint (later). **Phase:** 0 — _done in PR 1_

### P0-02 ADRs for core decisions

- **Goal:** ADRs for workspace manager, data access, realtime, job queue, agent framework, renderer/animation, credential encryption, runner protocol.
- **Acceptance:** ADR 0002–0009 present (plus 0010–0013). **Phase:** 0 — _done in PR 1_

### P0-03 Decisions needed list

- **Goal:** open owner decisions O-1…O-9 listed in PR 1 with defaults. **Phase:** 0 — _done_

### P0-04 Verify Vercel, Supabase, Railway plan terms

- **Goal:** know which plans commercial use requires and their price.
- **Requirements:** source and date per statement; no account or plan created.
- **Acceptance:** `docs/TECH_STACK.md` hosting table has no "unverified" rows. **Phase:** 0 (follow-up)

### P0-05 Provider terms re-check

- **Goal:** set registry status of OpenRouter, OpenAI API, Anthropic API based on read terms.
- **Acceptance:** `PROVIDER_COMPLIANCE.md` "checked by us" filled. **Security:** data processing terms, training opt-out. **Phase:** 0/5

### P0-06 Reference projects deep-dive (auth providers, RevenueCat, release)

- **Goal:** finish open rows in `REFERENCE_PROJECTS.md`. **Phase:** 0 (follow-up)

### P0-07 Open-source deep review

- **Goal:** pin commits, read licence files, check security history for each candidate, esp. Mastra `ee/` boundaries and OpenClaw skill-marketplace incidents.
- **Acceptance:** all "not reviewed" cells filled. **Phase:** 0 (follow-up)

### P0-08 Cost model numbers

- **Goal:** fill `COST_MODEL.md` with checked prices. **Dependencies:** P0-04, P0-05. **Phase:** 0/5
