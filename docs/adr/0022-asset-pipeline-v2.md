# ADR 0022: Asset pipeline v2 – multiple species, stage parts and slot composition

Status: Accepted (phase 8); extends ADR 0007

Date: 2026-12-20

## Context

ADR 0007 defined one species with SVG frames and a platform-neutral animation manifest. Phase 8 needs three species, stage-dependent looks (baby, child, two adult forms), worn accessories and homes, rendered the same on web, mobile and desktop, with only original art (AGENTS.md "Do not").

## Decision

1. `scripts/generate-pet-assets.mjs` is a generic generator: each species is data (palette, body path, crest per stage/form); items (accessories, homes, decorations) are drawn by the same script. Output: `assets/pets/<species>/{manifest.json, CREDITS.md, frames/, parts/}`, `assets/items/`, and TypeScript modules in `packages/pet-assets/src/generated/`. `pnpm assets:check` fails CI when generated files are out of date.
2. Manifest `schemaVersion: 2` adds `stages`: `{baby, child, adult: {forms: {bright, wild}}}`, each with a `scale` and a `crest` part file. Version 1 manifests stay valid.
3. Frames contain empty slot groups `<g data-slot="crest|neck|head">`. `composeFrame` fills them with the stage crest and the worn accessories and wraps the drawing in a scale transform around the feet (64,116). Composition is string-based on generated, trusted SVG only; no user content enters an SVG.
4. Homes are 256×160 scenes with six fixed decoration spots (`DECORATION_SLOTS`); `homeScene` places decorations, `itemPreview` crops an item for lists.
5. All sprite components (web, mobile, desktop) take an optional `look` (`stage`, `form`, `appearance`) and fall back to a plain baby.

## Alternatives

- One SVG per stage × form × accessory combination: grows multiplicatively and is hard to keep consistent.
- Runtime layering with several stacked images: needs aligned canvases per platform; one composed SVG works everywhere the frame player already works.
- Third-party art packs: licence risk and against the "original art only" rule.

## Consequences

- 133 generated drawings; adding a species or item is a data change plus `pnpm assets:generate`.
- Tests check that species and items match the protocol catalogue and the SQL seed, and that every slot and crest part exists.
