# 0007 Pet renderer and platform-neutral animation manifest

- Status: Accepted
- Date: 2026-12-14

## Context

The pet appears on web, mobile and desktop (Tauri WebView). The MVP needs the most resource-saving 2D renderer and a platform-neutral format. No Unity.

## Decision

- Assets: own SVG frames per animation state, packed later into sprite sheets by a build script.
- Manifest `assets/pets/<species>/manifest.json`, validated by a Zod schema in `packages/protocol`: species id, licence and author per asset, states (`idle`, `walk`, `sit`, `sleep`, `eat`, `happy`, `curious`, `thinking`, `working`, `talking`, `greeting`, `traveling`, plus `egg`, `hatching`), frames with duration, loop flag, allowed transitions, anchor points (feet, head, mouth).
- Renderers: web and desktop draw frames with a small Canvas/DOM sprite player; mobile with `react-native-svg` first, React Native Skia only if frame rate needs it.
- Rive stays an option for later species; the manifest can hold a `rive` source with state-machine inputs mapped to the same state names.

## Alternatives

- Rive everywhere: great authoring, but a runtime per platform and a proprietary editor for assets.
- Lottie: heavy JSON, weaker interactivity.
- React Native Skia everywhere: strong on mobile, larger web bundle (CanvasKit WASM).

## Consequences

Lowest runtime cost; animation quality depends on our own drawn frames. Implemented in Phase 2.
