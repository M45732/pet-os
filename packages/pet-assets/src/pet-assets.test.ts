import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnimationManifestSchema,
  ITEM_CATALOGUE,
  PET_ANIMATION_STATES,
  SPECIES_IDS,
} from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import {
  assetsFor,
  clipDuration,
  clipFor,
  composeFrame,
  frameAt,
  homeScene,
  ITEM_ART,
  itemPreview,
  layersFor,
  lookFrame,
  SPECIES_ASSETS,
  svgDataUrl,
} from './index';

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

  it('every species in the protocol has artwork, and only those', () => {
    expect(Object.keys(SPECIES_ASSETS).sort()).toEqual([...SPECIES_IDS].sort());
  });

  it('every catalogue item has art of the right kind and slot, and nothing else has', () => {
    expect(Object.keys(ITEM_ART).sort()).toEqual(ITEM_CATALOGUE.map((i) => i.id).sort());
    for (const item of ITEM_CATALOGUE) {
      const art = ITEM_ART[item.id]!;
      expect(art.kind).toBe(item.kind);
      if ('slot' in item) expect(art.slot).toBe(item.slot);
      expect(art.svg).not.toMatch(/<script|href=|<image|<foreignObject|on[a-z]+=/i);
      expect(art.svg.length).toBeLessThan(4000);
    }
  });

  it('the SQL seed lists the same species and items as the protocol', () => {
    const sql = readFileSync(
      join(root, 'supabase/migrations/20261220150000_phase8_progression.sql'),
      'utf8',
    );
    for (const id of SPECIES_IDS)
      expect(
        sql +
          readFileSync(join(root, 'supabase/migrations/20261214190000_phase2_pets.sql'), 'utf8'),
      ).toContain(`('${id}'`);
    for (const item of ITEM_CATALOGUE) expect(sql).toContain(`('${item.id}', '${item.kind}'`);
  });

  for (const [id, { manifest, frames, parts }] of Object.entries(SPECIES_ASSETS)) {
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

    it(`${id}: every stage has a crest part; hatched frames carry the three slots`, () => {
      const stages = manifest.stages!;
      for (const p of [stages.baby, stages.child, ...Object.values(stages.adult.forms)]) {
        expect(parts[p.crest], p.crest).toBeTruthy();
      }
      const idle = frames[manifest.states.idle!.frames[0]!.file]!;
      for (const slot of ['crest', 'head', 'neck']) expect(idle).toContain(`data-slot="${slot}"`);
    });

    it(`${id}: frames contain no scripts, external references or raster images`, () => {
      for (const svg of [...Object.values(frames), ...Object.values(parts)]) {
        expect(svg).not.toMatch(/<script|href=|<image|<foreignObject|on[a-z]+=/i);
      }
    });

    it(`${id}: every asset has a credit with author and licence`, () => {
      expect(manifest.credits.every((c) => c.author && c.license)).toBe(true);
    });
  }
});

describe('composition', () => {
  const sprout = assetsFor('sprout');
  const idle = sprout.manifest.states.idle!.frames[0]!.file;

  it('fills crest and accessories into the slots and scales young pets', () => {
    const baby = lookFrame(sprout, idle, { stage: 'baby', appearance: { head: 'party_hat' } });
    expect(baby).not.toContain('data-slot');
    expect(baby).toContain(ITEM_ART.party_hat!.svg);
    expect(baby).toContain('translate(64 116) scale(0.8)');
    const adult = lookFrame(sprout, idle, { stage: 'adult', form: 'wild' });
    expect(adult).toContain(sprout.parts['parts/crest-wild.svg']!);
    expect(adult).not.toContain('translate(64 116) scale(');
    expect(adult.startsWith('<svg')).toBe(true);
    expect(adult.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('ignores items in the wrong slot and unknown ids; eggs wear nothing', () => {
    const l = layersFor(sprout, { stage: 'child', appearance: { head: 'scarf', neck: 'nope' } });
    expect(l).toMatchObject({ head: '', neck: '', scale: 0.9 });
    expect(layersFor(sprout, { stage: 'egg', appearance: { head: 'party_hat' } }).head).toBe('');
    expect(composeFrame('<svg><g data-slot="head"></g></svg>', { ...l, scale: 1 })).toBe(
      '<svg><g></g></svg>',
    );
  });

  it('draws homes with decorations and item previews', () => {
    const scene = homeScene('home_burrow', { deco_1: 'deco_lamp', deco_2: 'party_hat' });
    expect(scene).toContain(ITEM_ART.home_burrow!.svg);
    expect(scene).toContain(ITEM_ART.deco_lamp!.svg);
    expect(scene).not.toContain(ITEM_ART.party_hat!.svg);
    expect(homeScene(null, {})).toContain(ITEM_ART.home_nest!.svg);
    expect(itemPreview('scarf')).toContain('viewBox');
    expect(itemPreview('nope')).toBe('');
  });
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
