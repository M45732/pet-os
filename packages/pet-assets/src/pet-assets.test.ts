import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnimationManifestSchema, PET_ANIMATION_STATES } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { assetsFor, clipDuration, clipFor, frameAt, SPECIES_ASSETS, svgDataUrl } from './index';

const root = join(import.meta.dirname, '../../..');

describe('species assets', () => {
  it('generated files are up to date with the generator', () => {
    const out = execFileSync(
      process.execPath,
      [join(root, 'scripts/generate-pet-assets.mjs'), '--check'],
      {
        encoding: 'utf8',
      },
    );
    expect(out).toContain('up to date');
  });

  for (const [id, { manifest, frames }] of Object.entries(SPECIES_ASSETS)) {
    it(`${id}: manifest is valid, covers every state and references existing frames`, () => {
      expect(AnimationManifestSchema.safeParse(manifest).success).toBe(true);
      const onDisk = JSON.parse(
        readFileSync(join(root, 'assets/pets', id, 'manifest.json'), 'utf8'),
      );
      expect(onDisk).toEqual(manifest);
      for (const state of PET_ANIMATION_STATES) {
        const clip = manifest.states[state]!;
        for (const f of clip.frames) {
          expect(frames[f.file], f.file).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
        }
      }
    });

    it(`${id}: frames contain no scripts, external references or raster images`, () => {
      for (const svg of Object.values(frames)) {
        expect(svg).not.toMatch(/<script|href=|<image|<foreignObject|on[a-z]+=/i);
      }
    });

    it(`${id}: every asset has a credit with author and licence`, () => {
      expect(manifest.credits.every((c) => c.author && c.license)).toBe(true);
    });
  }
});

describe('clip player', () => {
  const { manifest } = assetsFor('sprout');

  it('loops a looping clip', () => {
    const clip = clipFor(manifest, 'idle');
    const total = clipDuration(clip);
    expect(frameAt(clip, 0).index).toBe(0);
    expect(frameAt(clip, total).index).toBe(0);
    expect(frameAt(clip, clip.frames[0]!.durationMs).index).toBe(1);
    expect(frameAt(clip, 10).nextInMs).toBe(clip.frames[0]!.durationMs - 10);
  });

  it('ends a non-looping clip on its last frame', () => {
    const clip = clipFor(manifest, 'hatching');
    const end = frameAt(clip, clipDuration(clip) + 1);
    expect(end).toEqual({ index: clip.frames.length - 1, nextInMs: null, done: true });
    expect(clip.next).toBe('greeting');
  });

  it('falls back to the default species and encodes data URLs', () => {
    expect(assetsFor('unknown').manifest.speciesId).toBe('sprout');
    expect(svgDataUrl('<svg/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E');
  });
});
