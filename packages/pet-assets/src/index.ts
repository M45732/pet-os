import type { AnimationManifest, PetAppearance, PetForm, PetStage } from '@pet-agent/protocol';
import { DECORATION_SLOTS, ITEM_ART, type ItemArt } from './generated/items';
import { pebbleFrames, pebbleManifest, pebbleParts } from './generated/pebble';
import { puffFrames, puffManifest, puffParts } from './generated/puff';
import { sproutFrames, sproutManifest, sproutParts } from './generated/sprout';

export * from './player';
export { DECORATION_SLOTS, ITEM_ART, type ItemArt };

export interface SpeciesAssets {
  manifest: AnimationManifest;
  /** SVG markup by manifest frame file. */
  frames: Readonly<Record<string, string>>;
  /** SVG fragments by manifest part file (stage crests). */
  parts: Readonly<Record<string, string>>;
}

export const SPECIES_ASSETS: Readonly<Record<string, SpeciesAssets>> = {
  sprout: { manifest: sproutManifest, frames: sproutFrames, parts: sproutParts },
  pebble: { manifest: pebbleManifest, frames: pebbleFrames, parts: pebbleParts },
  puff: { manifest: puffManifest, frames: puffFrames, parts: puffParts },
};

/** Assets for a species; unknown ids fall back to the default species. */
export function assetsFor(speciesId: string): SpeciesAssets {
  return SPECIES_ASSETS[speciesId] ?? SPECIES_ASSETS.sprout!;
}

/** `data:` URL for an SVG frame, usable as an <img> source on the web. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** What the renderer needs to dress a frame: stage, adult form and worn items. */
export interface PetLook {
  stage: PetStage;
  form?: PetForm | null;
  appearance?: Partial<PetAppearance> | null;
}

export interface FrameLayers {
  /** Scale around the feet (babies are smaller). */
  scale: number;
  crest: string;
  head: string;
  neck: string;
}

const accessory = (id: string | null | undefined, slot: 'head' | 'neck'): string => {
  const art = id ? ITEM_ART[id] : undefined;
  return art && art.kind === 'accessory' && art.slot === slot ? art.svg : '';
};

/**
 * Layers for a look (ADR 0022). Eggs and the hatching peek use the baby crest;
 * unknown forms fall back to the first adult form; unknown items are skipped.
 */
export function layersFor(assets: SpeciesAssets, look: PetLook): FrameLayers {
  const stages = assets.manifest.stages;
  const head = accessory(look.appearance?.head, 'head');
  const neck = accessory(look.appearance?.neck, 'neck');
  if (!stages) return { scale: 1, crest: '', head, neck };
  const presentation =
    look.stage === 'adult'
      ? (stages.adult.forms[look.form ?? 'bright'] ?? Object.values(stages.adult.forms)[0]!)
      : look.stage === 'child'
        ? stages.child
        : stages.baby;
  return {
    scale: presentation.scale,
    crest: assets.parts[presentation.crest] ?? '',
    head: look.stage === 'egg' ? '' : head,
    neck: look.stage === 'egg' ? '' : neck,
  };
}

const SLOT_RE = /<g data-slot="(crest|head|neck)"([^>]*)><\/g>/g;
const FEET = { x: 64, y: 116 };

/**
 * Fills a frame's slot groups and applies the stage scale. Input and layers are
 * generated, trusted SVG (no user content), so plain string composition is safe.
 */
export function composeFrame(svg: string, layers: FrameLayers): string {
  const filled = svg.replace(
    SLOT_RE,
    (_, slot: 'crest' | 'head' | 'neck', attrs: string) => `<g${attrs}>${layers[slot]}</g>`,
  );
  if (layers.scale === 1) return filled;
  const open = filled.indexOf('>') + 1;
  const close = filled.lastIndexOf('</svg>');
  if (open <= 0 || close < open) return filled;
  const t = `translate(${FEET.x} ${FEET.y}) scale(${layers.scale}) translate(${-FEET.x} ${-FEET.y})`;
  return `${filled.slice(0, open)}<g transform="${t}">${filled.slice(open, close)}</g>${filled.slice(close)}`;
}

/** Convenience: the dressed frame for a look, or '' for an unknown file. */
export function lookFrame(assets: SpeciesAssets, file: string, look: PetLook): string {
  const svg = assets.frames[file];
  return svg ? composeFrame(svg, layersFor(assets, look)) : '';
}

/** Home scene (256x160) with decorations; `placed` maps slot to item id. */
export function homeScene(homeId: string | null, placed: Readonly<Record<string, string>>): string {
  const home = (
    homeId && ITEM_ART[homeId]?.kind === 'home' ? ITEM_ART[homeId] : ITEM_ART.home_nest
  )!;
  const decos = Object.entries(placed)
    .map(([slot, id]) => {
      const pos = DECORATION_SLOTS[slot];
      const art = ITEM_ART[id];
      if (!pos || !art || art.kind !== 'decoration') return '';
      return `<g transform="translate(${pos.x} ${pos.y})">${art.svg}</g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 160" width="256" height="160">${home.svg}${decos}</svg>\n`;
}

/** Single item preview for inventory lists. */
export function itemPreview(itemId: string): string {
  const art = ITEM_ART[itemId];
  if (!art) return '';
  const box =
    art.kind === 'home'
      ? '0 0 256 160'
      : art.kind === 'decoration'
        ? '0 0 48 48'
        : art.slot === 'head'
          ? '32 6 64 52'
          : '32 88 64 36';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${art.svg}</svg>\n`;
}
