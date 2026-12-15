import type { AnimationManifest } from '@pet-agent/protocol';
import { sproutFrames, sproutManifest } from './generated/sprout';

export * from './player';

export interface SpeciesAssets {
  manifest: AnimationManifest;
  /** SVG markup by manifest frame file. */
  frames: Readonly<Record<string, string>>;
}

export const SPECIES_ASSETS: Readonly<Record<string, SpeciesAssets>> = {
  sprout: { manifest: sproutManifest, frames: sproutFrames },
};

/** Assets for a species; unknown ids fall back to the default species. */
export function assetsFor(speciesId: string): SpeciesAssets {
  return SPECIES_ASSETS[speciesId] ?? SPECIES_ASSETS.sprout!;
}

/** `data:` URL for an SVG frame, usable as an <img> source on the web. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
