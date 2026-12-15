# 0014 Life engine: epoch-aligned steps with per-step seeds

- Status: Accepted
- Date: 2026-12-14

## Context

The plan requires a pure, deterministic `simulate(state, from, to, seed, rulesVersion)` with lazy evaluation and a seeded PRNG, so server and clients compute identical results (MASTER_PROMPT section 7). The server evaluates at arbitrary moments (reads, commands); an evaluation split into several windows must not differ from one long run.

## Decision

- Fixed 10-minute steps aligned to the Unix epoch; a snapshot stores `simulatedUntil` on that grid. Actions apply at their exact time on top of the state at the last grid point.
- One generator per step, seeded with FNV-1a of `life:<pet id>:<step index>` into mulberry32. A step never depends on earlier draws, so `simulate(simulate(s, b), c) = simulate(s, c)` (property-tested).
- Needs are rounded to three decimals after each step to keep snapshots small and stable.
- Rule sets are immutable and versioned (`RULES_V1`, `rulesFor(version)`); a snapshot keeps its version.
- Absences longer than 7 days are fast-forwarded (calm baseline) instead of simulated step by step; this is the only place where composition does not hold.

## Alternatives

- Continuous closed-form formulas per need: cheap for long gaps, but autonomous activity choice (sleep, explore, snack) is not expressible.
- One generator for the whole window: results would depend on where a window starts.
- Event-driven timers per pet on a worker: contradicts "no worker per pet, no per-second updates".

## Consequences

A 7-day evaluation costs about 1,000 steps (well under a millisecond each). Clients predicting animations use the same package; the server's result wins on conflict (`state_version`).
