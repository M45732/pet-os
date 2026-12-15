#!/usr/bin/env node
// Generates the original "sprout" mascot: SVG frames, manifest and credits under
// assets/pets/sprout/, plus a TypeScript module for the clients
// (packages/pet-assets/src/generated/sprout.ts). The artwork is drawn by this
// script from simple shapes; no third-party art is used (ADR 0007).
//
// Usage: node scripts/generate-pet-assets.mjs        (writes files)
//        node scripts/generate-pet-assets.mjs --check (fails if files are out of date)
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPECIES = 'sprout';
const assetDir = join(root, 'assets/pets', SPECIES);
const moduleFile = join(root, 'packages/pet-assets/src/generated', `${SPECIES}.ts`);

const C = {
  outline: '#2f5d4a',
  body: '#7ccfa8',
  belly: '#b4e8cc',
  feet: '#5fb58c',
  cheek: '#f3a6a0',
  leaf: '#5aa55a',
  leaf2: '#6cbf5f',
  egg: '#f6eed8',
  eggLine: '#8a7a5c',
  eggSpot: '#e6d4a6',
  accent: '#f06b7a',
  berry: '#e2574c',
  ink: '#2f5d4a',
  paper: '#ffffff',
  device: '#c9d3dd',
};

const n = (v) => Number(v.toFixed(2));

function eyes(kind) {
  const at = [50, 78];
  const dx = kind === 'look' ? 2 : 0;
  const dy = kind === 'up' ? -2 : 0;
  return at
    .map((x) => {
      if (kind === 'closed') {
        return `<path d="M${x - 5} 72 q5 5 10 0" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`;
      }
      const ry = kind === 'half' ? 2.5 : kind === 'wide' ? 6.5 : 5.5;
      const rx = kind === 'wide' ? 5 : 4.2;
      const hl =
        kind === 'half'
          ? ''
          : `<circle cx="${x + dx + 1.5}" cy="${72 + dy - 2}" r="1.6" fill="${C.paper}"/>`;
      return `<ellipse cx="${x + dx}" cy="${72 + dy}" rx="${rx}" ry="${ry}" fill="${C.ink}"/>${hl}`;
    })
    .join('');
}

function mouth(kind) {
  switch (kind) {
    case 'open':
      return `<ellipse cx="64" cy="88" rx="5.5" ry="4.5" fill="${C.ink}"/><ellipse cx="64" cy="90" rx="3" ry="1.8" fill="${C.accent}"/>`;
    case 'flat':
      return `<path d="M59 87 h10" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`;
    case 'o':
      return `<circle cx="64" cy="88" r="3" fill="${C.ink}"/>`;
    case 'chew':
      return `<path d="M57 88 q3.5 -3 7 0 q3.5 3 7 0" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`;
    default:
      return `<path d="M57 86 q7 7 14 0" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`;
  }
}

function leaf(angle) {
  return `<g transform="rotate(${angle} 64 42)"><path d="M64 42 C64 32 64 28 63 22" fill="none" stroke="${C.outline}" stroke-width="3" stroke-linecap="round"/><path d="M63 24 C51 11 40 18 44 27 C50 31 58 30 63 24Z" fill="${C.leaf}" stroke="${C.outline}" stroke-width="2" stroke-linejoin="round"/><path d="M64 24 C73 9 85 15 83 23 C79 29 69 29 64 24Z" fill="${C.leaf2}" stroke="${C.outline}" stroke-width="2" stroke-linejoin="round"/></g>`;
}

const EXTRAS = {
  zzz: (i) => {
    const o = i % 2 ? 4 : 0;
    return `<path d="M${90 + o} ${34 - o} h8 l-8 9 h8" fill="none" stroke="${C.ink}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><path d="M${103 + o} ${20 - o} h6 l-6 7 h6" fill="none" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity=".7"/>`;
  },
  question: () =>
    `<path d="M98 26 q0 -9 8 -9 q8 0 8 8 q0 6 -8 8 v5" fill="none" stroke="${C.ink}" stroke-width="3.5" stroke-linecap="round"/><circle cx="106" cy="45" r="2.4" fill="${C.ink}"/>`,
  heart: (i) => {
    const y = i % 2 ? 18 : 24;
    return `<path d="M104 ${y + 8} c-7 -9 -18 0 -9 9 l9 9 l9 -9 c9 -9 -2 -18 -9 -9z" fill="${C.accent}" stroke="${C.outline}" stroke-width="1.5"/>`;
  },
  berry: () =>
    `<circle cx="86" cy="98" r="7" fill="${C.berry}" stroke="${C.outline}" stroke-width="2"/><path d="M86 91 q3 -5 7 -4" fill="none" stroke="${C.leaf}" stroke-width="2.5" stroke-linecap="round"/><circle cx="58" cy="96" r="1.5" fill="${C.berry}"/><circle cx="70" cy="98" r="1.2" fill="${C.berry}"/>`,
  thought: () =>
    `<circle cx="84" cy="44" r="2.5" fill="${C.paper}" stroke="${C.ink}" stroke-width="1.5"/><circle cx="91" cy="35" r="4" fill="${C.paper}" stroke="${C.ink}" stroke-width="1.5"/><ellipse cx="106" cy="20" rx="15" ry="11" fill="${C.paper}" stroke="${C.ink}" stroke-width="2"/><circle cx="100" cy="20" r="1.8" fill="${C.ink}"/><circle cx="106" cy="20" r="1.8" fill="${C.ink}"/><circle cx="112" cy="20" r="1.8" fill="${C.ink}"/>`,
  laptop: (i) =>
    `<rect x="38" y="94" width="52" height="20" rx="3" fill="${C.device}" stroke="${C.outline}" stroke-width="2"/><path d="M44 ${i % 2 ? 101 : 104} h${i % 2 ? 30 : 22} M44 ${i % 2 ? 107 : 109} h${i % 2 ? 18 : 28}" stroke="${C.outline}" stroke-width="2" stroke-linecap="round"/>`,
  speech: () =>
    `<path d="M88 8 h30 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-20 l-8 7 v-7 h-2 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6z" fill="${C.paper}" stroke="${C.ink}" stroke-width="2"/><circle cx="96" cy="20" r="2" fill="${C.ink}"/><circle cx="103" cy="20" r="2" fill="${C.ink}"/><circle cx="110" cy="20" r="2" fill="${C.ink}"/>`,
  wave: (i) => {
    const a = i % 2 ? -30 : -55;
    return `<ellipse cx="104" cy="70" rx="7" ry="13" transform="rotate(${a} 100 82)" fill="${C.body}" stroke="${C.outline}" stroke-width="3"/>`;
  },
  sparkle: (i) => {
    const s = (x, y, r) =>
      `<path d="M${x} ${y - r} L${x + r / 3} ${y - r / 3} L${x + r} ${y} L${x + r / 3} ${y + r / 3} L${x} ${y + r} L${x - r / 3} ${y + r / 3} L${x - r} ${y} L${x - r / 3} ${y - r / 3}Z" fill="#f7c948"/>`;
    return i % 2 ? s(22, 36, 6) + s(108, 28, 4) : s(26, 30, 4) + s(104, 34, 6);
  },
  motion: (i) => {
    const o = i % 2 ? 3 : 0;
    return [60, 76, 92]
      .map(
        (y) =>
          `<path d="M${6 + o} ${y} h${12 - o}" stroke="${C.ink}" stroke-width="2.5" stroke-linecap="round" opacity=".5"/>`,
      )
      .join('');
  },
};

function sprout(o = {}) {
  const {
    dy = 0,
    sx = 1,
    sy = 1,
    eyes: e = 'open',
    mouth: m = 'smile',
    leaf: l = 0,
    extras = [],
    i = 0,
  } = o;
  const shadow = `<ellipse cx="64" cy="117" rx="${n(30 * sx - dy / 2)}" ry="5" fill="#000" opacity=".12"/>`;
  const body =
    `<g transform="translate(64 ${112 + dy}) scale(${sx} ${sy}) translate(-64 -112)">` +
    `<ellipse cx="50" cy="110" rx="9" ry="5" fill="${C.feet}" stroke="${C.outline}" stroke-width="2"/>` +
    `<ellipse cx="78" cy="110" rx="9" ry="5" fill="${C.feet}" stroke="${C.outline}" stroke-width="2"/>` +
    leaf(l) +
    `<path d="M64 40 C96 40 104 70 104 86 C104 104 86 112 64 112 C42 112 24 104 24 86 C24 70 32 40 64 40Z" fill="${C.body}" stroke="${C.outline}" stroke-width="3"/>` +
    `<ellipse cx="64" cy="96" rx="22" ry="12" fill="${C.belly}"/>` +
    `<ellipse cx="41" cy="84" rx="5" ry="3" fill="${C.cheek}" opacity=".8"/>` +
    `<ellipse cx="87" cy="84" rx="5" ry="3" fill="${C.cheek}" opacity=".8"/>` +
    eyes(e) +
    mouth(m) +
    `</g>`;
  const front = extras.map((x) => EXTRAS[x](i)).join('');
  return shadow + body + front;
}

function egg(o = {}) {
  const { wobble = 0, crack = 0, burst = false } = o;
  const shadow = `<ellipse cx="64" cy="117" rx="28" ry="5" fill="#000" opacity=".12"/>`;
  const cracks = ['M44 70 l6 6 l5 -6 l6 6', 'M60 76 l6 -6 l6 6 l6 -5', 'M78 71 l6 6 l4 -4']
    .slice(0, crack)
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="${C.eggLine}" stroke-width="2.5" stroke-linejoin="round"/>`,
    )
    .join('');
  if (burst) {
    const peek = sprout({ dy: -6, sx: 0.8, sy: 0.8, eyes: 'wide', mouth: 'open' });
    return (
      shadow +
      `<g transform="translate(13 10) scale(0.8)">${peek}</g>` +
      `<path d="M28 82 l8 -8 l8 8 l8 -8 l8 8 l8 -8 l8 8 l8 -8 l8 8 l8 -8 C100 104 84 116 64 116 C44 116 28 104 28 82Z" fill="${C.egg}" stroke="${C.eggLine}" stroke-width="3" stroke-linejoin="round"/>` +
      EXTRAS.sparkle(0)
    );
  }
  return (
    shadow +
    `<g transform="rotate(${wobble} 64 114)">` +
    `<path d="M64 24 C88 24 100 62 100 82 C100 104 84 116 64 116 C44 116 28 104 28 82 C28 62 40 24 64 24Z" fill="${C.egg}" stroke="${C.eggLine}" stroke-width="3"/>` +
    `<ellipse cx="52" cy="52" rx="6" ry="8" fill="${C.eggSpot}"/><ellipse cx="78" cy="92" rx="8" ry="6" fill="${C.eggSpot}"/><ellipse cx="74" cy="44" rx="4" ry="5" fill="${C.eggSpot}"/>` +
    cracks +
    `</g>`
  );
}

const svg = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">${inner}</svg>\n`;

// state -> frames [{ draw, ms }]
const clips = {
  egg: {
    loop: true,
    frames: [
      [egg(), 900],
      [egg({ wobble: -4 }), 180],
      [egg({ wobble: 4 }), 180],
    ],
  },
  hatching: {
    loop: false,
    next: 'greeting',
    frames: [
      [egg({ crack: 1, wobble: -3 }), 300],
      [egg({ crack: 2, wobble: 3 }), 300],
      [egg({ crack: 3, wobble: -5 }), 300],
      [egg({ burst: true }), 700],
    ],
  },
  idle: {
    loop: true,
    frames: [
      [sprout(), 700],
      [sprout({ eyes: 'closed' }), 140],
      [sprout(), 600],
      [sprout({ dy: -1, sy: 1.02, leaf: 4 }), 600],
    ],
  },
  walk: {
    loop: true,
    frames: [
      [sprout({ dy: -4, leaf: -10, sx: 0.98 }), 200],
      [sprout({ leaf: 0 }), 200],
      [sprout({ dy: -4, leaf: 10, sx: 1.02 }), 200],
      [sprout({ leaf: 0 }), 200],
    ],
  },
  sit: {
    loop: true,
    frames: [
      [sprout({ dy: 3, sy: 0.92, sx: 1.04, eyes: 'half' }), 1200],
      [sprout({ dy: 3, sy: 0.92, sx: 1.04, eyes: 'closed' }), 160],
    ],
  },
  sleep: {
    loop: true,
    frames: [
      [
        sprout({
          dy: 3,
          sy: 0.93,
          sx: 1.04,
          eyes: 'closed',
          mouth: 'o',
          leaf: -18,
          extras: ['zzz'],
          i: 0,
        }),
        1000,
      ],
      [
        sprout({
          dy: 2,
          sy: 0.96,
          sx: 1.02,
          eyes: 'closed',
          mouth: 'o',
          leaf: -16,
          extras: ['zzz'],
          i: 1,
        }),
        1000,
      ],
    ],
  },
  eat: {
    loop: true,
    frames: [
      [sprout({ mouth: 'chew', eyes: 'closed', extras: ['berry'] }), 260],
      [sprout({ mouth: 'open', extras: ['berry'] }), 260],
    ],
  },
  happy: {
    loop: true,
    frames: [
      [
        sprout({
          dy: -8,
          sy: 1.04,
          eyes: 'closed',
          mouth: 'open',
          leaf: 8,
          extras: ['heart'],
          i: 0,
        }),
        260,
      ],
      [
        sprout({ dy: 0, sy: 0.96, sx: 1.04, mouth: 'smile', leaf: -6, extras: ['heart'], i: 1 }),
        260,
      ],
    ],
  },
  curious: {
    loop: true,
    frames: [
      [sprout({ eyes: 'wide', mouth: 'o', leaf: 10, extras: ['question'] }), 550],
      [sprout({ eyes: 'look', mouth: 'o', leaf: -8, extras: ['question'] }), 550],
    ],
  },
  thinking: {
    loop: true,
    frames: [
      [sprout({ eyes: 'up', mouth: 'flat', extras: ['thought'] }), 800],
      [sprout({ eyes: 'up', mouth: 'flat', leaf: 6, extras: ['thought'] }), 800],
    ],
  },
  working: {
    loop: true,
    frames: [
      [sprout({ eyes: 'half', mouth: 'flat', extras: ['laptop'], i: 0 }), 400],
      [sprout({ eyes: 'half', mouth: 'flat', extras: ['laptop'], i: 1 }), 400],
    ],
  },
  talking: {
    loop: true,
    frames: [
      [sprout({ mouth: 'open', extras: ['speech'] }), 200],
      [sprout({ mouth: 'smile', extras: ['speech'] }), 200],
    ],
  },
  greeting: {
    loop: true,
    frames: [
      [sprout({ mouth: 'open', eyes: 'closed', leaf: 8, extras: ['wave', 'sparkle'], i: 0 }), 320],
      [sprout({ mouth: 'smile', leaf: -4, extras: ['wave', 'sparkle'], i: 1 }), 320],
    ],
  },
  traveling: {
    loop: true,
    frames: [
      [sprout({ sx: 1.06, sy: 0.95, leaf: -20, extras: ['motion'], i: 0 }), 180],
      [sprout({ dy: -3, sx: 1.04, sy: 0.97, leaf: -24, extras: ['motion'], i: 1 }), 180],
    ],
  },
};

const STATES = Object.keys(clips);
const hatchedStates = STATES.filter((s) => s !== 'egg' && s !== 'hatching');

const frames = {};
const manifest = {
  schemaVersion: 1,
  speciesId: SPECIES,
  viewBox: { width: 128, height: 128 },
  anchors: { feet: { x: 64, y: 112 }, head: { x: 64, y: 40 }, mouth: { x: 64, y: 88 } },
  credits: [
    {
      files: 'frames/',
      author: 'PetOS project (drawn programmatically by scripts/generate-pet-assets.mjs)',
      license: 'Project-owned original artwork, same terms as this repository',
      source: 'scripts/generate-pet-assets.mjs',
    },
  ],
  states: {},
  transitions: {},
};
for (const state of STATES) {
  const clip = clips[state];
  manifest.states[state] = {
    frames: clip.frames.map(([inner, ms], i) => {
      const file = `frames/${state}-${i + 1}.svg`;
      frames[file] = svg(inner);
      return { file, durationMs: ms };
    }),
    loop: clip.loop,
    ...(clip.next ? { next: clip.next } : {}),
  };
  manifest.transitions[state] =
    state === 'egg'
      ? ['hatching']
      : state === 'hatching'
        ? ['greeting', 'idle']
        : hatchedStates.filter((s) => s !== state);
}

const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
const credits = `# Credits: ${SPECIES}

All files in \`frames/\` are original artwork of the PetOS project, drawn programmatically by
\`scripts/generate-pet-assets.mjs\` from basic shapes. No third-party characters, art or
trademarks are used. Licence: project-owned, same terms as this repository.

Regenerate with \`pnpm assets:generate\`; never edit the SVG files by hand.
`;
const tsModule = `// Generated by scripts/generate-pet-assets.mjs. Do not edit.
import type { AnimationManifest } from '@pet-agent/protocol';

export const sproutManifest: AnimationManifest = ${JSON.stringify(manifest, null, 2)};

/** SVG markup per manifest frame file. */
export const sproutFrames: Readonly<Record<string, string>> = ${JSON.stringify(frames, null, 2)};
`;

const outputs = new Map([
  [join(assetDir, 'manifest.json'), manifestJson],
  [join(assetDir, 'CREDITS.md'), credits],
  [moduleFile, tsModule],
  ...Object.entries(frames).map(([file, content]) => [join(assetDir, file), content]),
]);

if (process.argv.includes('--check')) {
  const stale = [...outputs].filter(
    ([file, content]) => !existsSync(file) || readFileSync(file, 'utf8') !== content,
  );
  const frameDir = join(assetDir, 'frames');
  const extra = existsSync(frameDir)
    ? readdirSync(frameDir).filter((f) => !frames[`frames/${f}`])
    : [];
  if (stale.length || extra.length) {
    console.error('pet assets are out of date; run pnpm assets:generate');
    for (const [file] of stale) console.error(`  stale: ${file}`);
    for (const f of extra) console.error(`  extra: frames/${f}`);
    process.exit(1);
  }
  console.log(`pet assets up to date (${Object.keys(frames).length} frames)`);
} else {
  rmSync(join(assetDir, 'frames'), { recursive: true, force: true });
  for (const [file, content] of outputs) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  console.log(`wrote ${outputs.size} files for ${SPECIES}`);
}
