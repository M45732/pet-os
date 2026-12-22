#!/usr/bin/env node
// Generates all original pet artwork (ADR 0007, ADR 0022):
//   assets/pets/<species>/  manifest.json, CREDITS.md, frames/*.svg, parts/*.svg
//   assets/items/           manifest.json, CREDITS.md, <item>.svg
//   packages/pet-assets/src/generated/<species>.ts and items.ts (for the clients)
// Everything is drawn by this script from simple shapes; no third-party art is used.
//
// Frames contain empty slot groups (`<g data-slot="crest|neck|head">`) inside the
// body's transform, so stage crests and accessories follow every bounce. The
// clients fill them at render time (packages/pet-assets composeFrame).
//
// Usage: node scripts/generate-pet-assets.mjs        (writes files)
//        node scripts/generate-pet-assets.mjs --check (fails if files are out of date)
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const generatedDir = join(root, 'packages/pet-assets/src/generated');
const AUTHOR = 'PetOS project (drawn programmatically by scripts/generate-pet-assets.mjs)';
const LICENSE = 'Project-owned original artwork, same terms as this repository';

const n = (v) => Number(v.toFixed(2));
const INK = '#2f3b4a';
const PAPER = '#ffffff';

// ---------------------------------------------------------------- species

const SPECIES = {
  sprout: {
    palette: {
      outline: '#2f5d4a',
      body: '#7ccfa8',
      belly: '#b4e8cc',
      feet: '#5fb58c',
      cheek: '#f3a6a0',
      egg: '#f6eed8',
      eggLine: '#8a7a5c',
      eggSpot: '#e6d4a6',
    },
    body: 'M64 40 C96 40 104 70 104 86 C104 104 86 112 64 112 C42 112 24 104 24 86 C24 70 32 40 64 40Z',
    crest: {
      baby: (c) => leafPair(c, 0.6),
      child: (c) => leafPair(c, 1),
      bright: (c) =>
        leafPair(c, 1) +
        flower(64, 20, 7, '#f7a8c4', '#f7d154', c.outline) +
        flower(48, 26, 4.5, '#ffffff', '#f7d154', c.outline),
      wild: (c) =>
        leafPair(c, 1.15) +
        `<g transform="rotate(-28 64 42)">${stemLeaf(c, 0.8)}</g><g transform="rotate(28 64 42)">${stemLeaf(c, 0.8)}</g>`,
    },
  },
  pebble: {
    palette: {
      outline: '#4a4f5c',
      body: '#aab3c2',
      belly: '#d3d9e3',
      feet: '#8e98a8',
      cheek: '#f0b3a8',
      egg: '#e8ebf0',
      eggLine: '#6d7484',
      eggSpot: '#c3cad6',
    },
    body: 'M64 46 C94 46 108 66 108 86 C108 106 88 112 64 112 C40 112 20 106 20 86 C20 66 34 46 64 46Z',
    speckles: [
      [40, 62, 2.5],
      [86, 58, 2],
      [92, 76, 1.6],
      [34, 78, 1.8],
    ],
    crest: {
      baby: (c) => crystal(64, 46, 5, 10, '#9fd8f0', c.outline),
      child: (c) =>
        crystal(60, 48, 6, 14, '#9fd8f0', c.outline) + crystal(72, 48, 4, 9, '#c6b3f2', c.outline),
      bright: (c) =>
        crystal(52, 50, 6, 14, '#c6b3f2', c.outline) +
        crystal(64, 48, 8, 24, '#9fd8f0', c.outline) +
        crystal(76, 50, 6, 16, '#f7c6e0', c.outline),
      wild: (c) =>
        `<path d="M40 52 C44 40 56 38 64 42 C72 38 86 40 88 52 C76 48 52 48 40 52Z" fill="#79b26a" stroke="${c.outline}" stroke-width="2" stroke-linejoin="round"/>` +
        flower(76, 40, 4, '#ffffff', '#f7d154', c.outline) +
        crystal(56, 46, 4, 10, '#9fd8f0', c.outline),
    },
  },
  puff: {
    palette: {
      outline: '#5a4f7a',
      body: '#d9d2f5',
      belly: '#f2efff',
      feet: '#b9aee6',
      cheek: '#f5a9c8',
      egg: '#f3f0fb',
      eggLine: '#7d72a0',
      eggSpot: '#dcd5f2',
    },
    body: 'M40 112 C26 112 20 100 24 92 C16 82 22 66 36 68 C36 52 52 42 64 46 C76 42 92 52 92 66 C106 64 112 80 104 92 C110 102 102 112 88 112Z',
    crest: {
      baby: (c) => curl(64, 44, 0.6, c),
      child: (c) => curl(64, 44, 1, c),
      bright: (c) =>
        curl(64, 44, 1, c) +
        `<path d="M36 46 C40 22 88 22 92 46" fill="none" stroke="#f28b82" stroke-width="4" stroke-linecap="round"/>` +
        `<path d="M41 46 C45 28 83 28 87 46" fill="none" stroke="#f7d154" stroke-width="4" stroke-linecap="round"/>` +
        `<path d="M46 46 C50 34 78 34 82 46" fill="none" stroke="#8fd19e" stroke-width="4" stroke-linecap="round"/>`,
      wild: (c) =>
        curl(64, 44, 1.1, c) +
        `<path d="M86 30 q8 -6 14 0 q6 6 0 10" fill="none" stroke="${c.outline}" stroke-width="2.5" stroke-linecap="round"/>` +
        `<path d="M28 36 q-6 -8 2 -12 q8 -2 8 6" fill="none" stroke="${c.outline}" stroke-width="2.5" stroke-linecap="round"/>`,
    },
  },
};

function stemLeaf(c, s) {
  return `<g transform="translate(64 42) scale(${s}) translate(-64 -42)"><path d="M64 42 C64 32 64 28 63 22" fill="none" stroke="${c.outline}" stroke-width="3" stroke-linecap="round"/><path d="M63 24 C51 11 40 18 44 27 C50 31 58 30 63 24Z" fill="#5aa55a" stroke="${c.outline}" stroke-width="2" stroke-linejoin="round"/></g>`;
}

function leafPair(c, s) {
  return `<g transform="translate(64 42) scale(${s}) translate(-64 -42)"><path d="M64 42 C64 32 64 28 63 22" fill="none" stroke="${c.outline}" stroke-width="3" stroke-linecap="round"/><path d="M63 24 C51 11 40 18 44 27 C50 31 58 30 63 24Z" fill="#5aa55a" stroke="${c.outline}" stroke-width="2" stroke-linejoin="round"/><path d="M64 24 C73 9 85 15 83 23 C79 29 69 29 64 24Z" fill="#6cbf5f" stroke="${c.outline}" stroke-width="2" stroke-linejoin="round"/></g>`;
}

function flower(x, y, r, petal, heart, outline) {
  const petals = [0, 72, 144, 216, 288]
    .map((a) => {
      const rad = (a * Math.PI) / 180;
      return `<circle cx="${n(x + Math.sin(rad) * r)}" cy="${n(y - Math.cos(rad) * r)}" r="${n(r * 0.7)}" fill="${petal}" stroke="${outline}" stroke-width="1.2"/>`;
    })
    .join('');
  return `${petals}<circle cx="${x}" cy="${y}" r="${n(r * 0.55)}" fill="${heart}" stroke="${outline}" stroke-width="1.2"/>`;
}

function crystal(x, base, w, h, fill, outline) {
  return `<path d="M${x - w} ${base} L${x - w} ${base - h * 0.6} L${x} ${base - h} L${x + w} ${base - h * 0.6} L${x + w} ${base}Z" fill="${fill}" stroke="${outline}" stroke-width="2" stroke-linejoin="round"/><path d="M${x} ${base - h} L${x} ${base}" stroke="${PAPER}" stroke-width="1.2" opacity=".7"/>`;
}

function curl(x, y, s, c) {
  return `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 2 C-2 -10 10 -16 14 -8 C17 -2 10 2 6 -2 C3 -5 6 -9 9 -7" fill="none" stroke="${c.outline}" stroke-width="3" stroke-linecap="round"/><circle cx="-6" cy="-4" r="5" fill="${c.body}" stroke="${c.outline}" stroke-width="2"/></g>`;
}

// ---------------------------------------------------------------- faces and extras

function eyes(kind) {
  const at = [50, 78];
  const dx = kind === 'look' ? 2 : 0;
  const dy = kind === 'up' ? -2 : 0;
  return at
    .map((x) => {
      if (kind === 'closed') {
        return `<path d="M${x - 5} 72 q5 5 10 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
      }
      const ry = kind === 'half' ? 2.5 : kind === 'wide' ? 6.5 : 5.5;
      const rx = kind === 'wide' ? 5 : 4.2;
      const hl =
        kind === 'half'
          ? ''
          : `<circle cx="${x + dx + 1.5}" cy="${72 + dy - 2}" r="1.6" fill="${PAPER}"/>`;
      return `<ellipse cx="${x + dx}" cy="${72 + dy}" rx="${rx}" ry="${ry}" fill="${INK}"/>${hl}`;
    })
    .join('');
}

function mouth(kind) {
  switch (kind) {
    case 'open':
      return `<ellipse cx="64" cy="88" rx="5.5" ry="4.5" fill="${INK}"/><ellipse cx="64" cy="90" rx="3" ry="1.8" fill="#f06b7a"/>`;
    case 'flat':
      return `<path d="M59 87 h10" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
    case 'o':
      return `<circle cx="64" cy="88" r="3" fill="${INK}"/>`;
    case 'chew':
      return `<path d="M57 88 q3.5 -3 7 0 q3.5 3 7 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
    default:
      return `<path d="M57 86 q7 7 14 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
  }
}

const EXTRAS = {
  zzz: (i) => {
    const o = i % 2 ? 4 : 0;
    return `<path d="M${90 + o} ${34 - o} h8 l-8 9 h8" fill="none" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><path d="M${103 + o} ${20 - o} h6 l-6 7 h6" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity=".7"/>`;
  },
  question: () =>
    `<path d="M98 26 q0 -9 8 -9 q8 0 8 8 q0 6 -8 8 v5" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/><circle cx="106" cy="45" r="2.4" fill="${INK}"/>`,
  heart: (i) => {
    const y = i % 2 ? 18 : 24;
    return `<path d="M104 ${y + 8} c-7 -9 -18 0 -9 9 l9 9 l9 -9 c9 -9 -2 -18 -9 -9z" fill="#f06b7a" stroke="${INK}" stroke-width="1.5"/>`;
  },
  berry: () =>
    `<circle cx="86" cy="98" r="7" fill="#e2574c" stroke="${INK}" stroke-width="2"/><path d="M86 91 q3 -5 7 -4" fill="none" stroke="#5aa55a" stroke-width="2.5" stroke-linecap="round"/><circle cx="58" cy="96" r="1.5" fill="#e2574c"/><circle cx="70" cy="98" r="1.2" fill="#e2574c"/>`,
  thought: () =>
    `<circle cx="84" cy="44" r="2.5" fill="${PAPER}" stroke="${INK}" stroke-width="1.5"/><circle cx="91" cy="35" r="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.5"/><ellipse cx="106" cy="20" rx="15" ry="11" fill="${PAPER}" stroke="${INK}" stroke-width="2"/><circle cx="100" cy="20" r="1.8" fill="${INK}"/><circle cx="106" cy="20" r="1.8" fill="${INK}"/><circle cx="112" cy="20" r="1.8" fill="${INK}"/>`,
  laptop: (i) =>
    `<rect x="38" y="94" width="52" height="20" rx="3" fill="#c9d3dd" stroke="${INK}" stroke-width="2"/><path d="M44 ${i % 2 ? 101 : 104} h${i % 2 ? 30 : 22} M44 ${i % 2 ? 107 : 109} h${i % 2 ? 18 : 28}" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`,
  speech: () =>
    `<path d="M88 8 h30 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-20 l-8 7 v-7 h-2 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6z" fill="${PAPER}" stroke="${INK}" stroke-width="2"/><circle cx="96" cy="20" r="2" fill="${INK}"/><circle cx="103" cy="20" r="2" fill="${INK}"/><circle cx="110" cy="20" r="2" fill="${INK}"/>`,
  wave: (i, c) => {
    const a = i % 2 ? -30 : -55;
    return `<ellipse cx="104" cy="70" rx="7" ry="13" transform="rotate(${a} 100 82)" fill="${c.body}" stroke="${c.outline}" stroke-width="3"/>`;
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
          `<path d="M${6 + o} ${y} h${12 - o}" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" opacity=".5"/>`,
      )
      .join('');
  },
};

// ---------------------------------------------------------------- drawing

function creature(sp, o = {}) {
  const c = sp.palette;
  const {
    dy = 0,
    sx = 1,
    sy = 1,
    eyes: e = 'open',
    mouth: m = 'smile',
    leaf: l = 0,
    extras = [],
    i = 0,
    crest = null,
  } = o;
  const shadow = `<ellipse cx="64" cy="117" rx="${n(30 * sx - dy / 2)}" ry="5" fill="#000" opacity=".12"/>`;
  const speckles = (sp.speckles ?? [])
    .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.outline}" opacity=".25"/>`)
    .join('');
  // `crest` is set only for the static peek inside the hatching egg.
  const crestSlot = crest
    ? `<g transform="rotate(${l} 64 42)">${crest}</g>`
    : `<g data-slot="crest" transform="rotate(${l} 64 42)"></g>`;
  const body =
    `<g transform="translate(64 ${112 + dy}) scale(${sx} ${sy}) translate(-64 -112)">` +
    `<ellipse cx="50" cy="110" rx="9" ry="5" fill="${c.feet}" stroke="${c.outline}" stroke-width="2"/>` +
    `<ellipse cx="78" cy="110" rx="9" ry="5" fill="${c.feet}" stroke="${c.outline}" stroke-width="2"/>` +
    crestSlot +
    `<path d="${sp.body}" fill="${c.body}" stroke="${c.outline}" stroke-width="3"/>` +
    speckles +
    `<ellipse cx="64" cy="96" rx="22" ry="12" fill="${c.belly}"/>` +
    `<ellipse cx="41" cy="84" rx="5" ry="3" fill="${c.cheek}" opacity=".8"/>` +
    `<ellipse cx="87" cy="84" rx="5" ry="3" fill="${c.cheek}" opacity=".8"/>` +
    (crest ? '' : `<g data-slot="neck"></g>`) +
    eyes(e) +
    mouth(m) +
    (crest ? '' : `<g data-slot="head" transform="rotate(${n(l / 3)} 64 44)"></g>`) +
    `</g>`;
  const front = extras.map((x) => EXTRAS[x](i, c)).join('');
  return shadow + body + front;
}

function egg(sp, o = {}) {
  const c = sp.palette;
  const { wobble = 0, crack = 0, burst = false } = o;
  const shadow = `<ellipse cx="64" cy="117" rx="28" ry="5" fill="#000" opacity=".12"/>`;
  const cracks = ['M44 70 l6 6 l5 -6 l6 6', 'M60 76 l6 -6 l6 6 l6 -5', 'M78 71 l6 6 l4 -4']
    .slice(0, crack)
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="${c.eggLine}" stroke-width="2.5" stroke-linejoin="round"/>`,
    )
    .join('');
  if (burst) {
    const peek = creature(sp, {
      dy: -6,
      sx: 0.8,
      sy: 0.8,
      eyes: 'wide',
      mouth: 'open',
      crest: sp.crest.baby(c),
    });
    return (
      shadow +
      `<g transform="translate(13 10) scale(0.8)">${peek}</g>` +
      `<path d="M28 82 l8 -8 l8 8 l8 -8 l8 8 l8 -8 l8 8 l8 -8 l8 8 l8 -8 C100 104 84 116 64 116 C44 116 28 104 28 82Z" fill="${c.egg}" stroke="${c.eggLine}" stroke-width="3" stroke-linejoin="round"/>` +
      EXTRAS.sparkle(0)
    );
  }
  return (
    shadow +
    `<g transform="rotate(${wobble} 64 114)">` +
    `<path d="M64 24 C88 24 100 62 100 82 C100 104 84 116 64 116 C44 116 28 104 28 82 C28 62 40 24 64 24Z" fill="${c.egg}" stroke="${c.eggLine}" stroke-width="3"/>` +
    `<ellipse cx="52" cy="52" rx="6" ry="8" fill="${c.eggSpot}"/><ellipse cx="78" cy="92" rx="8" ry="6" fill="${c.eggSpot}"/><ellipse cx="74" cy="44" rx="4" ry="5" fill="${c.eggSpot}"/>` +
    cracks +
    `</g>`
  );
}

const svg = (inner, w = 128, h = 128) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${inner}</svg>\n`;

function clipsFor(sp) {
  const p = (o) => creature(sp, o);
  return {
    egg: {
      loop: true,
      frames: [
        [egg(sp), 900],
        [egg(sp, { wobble: -4 }), 180],
        [egg(sp, { wobble: 4 }), 180],
      ],
    },
    hatching: {
      loop: false,
      next: 'greeting',
      frames: [
        [egg(sp, { crack: 1, wobble: -3 }), 300],
        [egg(sp, { crack: 2, wobble: 3 }), 300],
        [egg(sp, { crack: 3, wobble: -5 }), 300],
        [egg(sp, { burst: true }), 700],
      ],
    },
    idle: {
      loop: true,
      frames: [
        [p(), 700],
        [p({ eyes: 'closed' }), 140],
        [p(), 600],
        [p({ dy: -1, sy: 1.02, leaf: 4 }), 600],
      ],
    },
    walk: {
      loop: true,
      frames: [
        [p({ dy: -4, leaf: -10, sx: 0.98 }), 200],
        [p({ leaf: 0 }), 200],
        [p({ dy: -4, leaf: 10, sx: 1.02 }), 200],
        [p({ leaf: 0 }), 200],
      ],
    },
    sit: {
      loop: true,
      frames: [
        [p({ dy: 3, sy: 0.92, sx: 1.04, eyes: 'half' }), 1200],
        [p({ dy: 3, sy: 0.92, sx: 1.04, eyes: 'closed' }), 160],
      ],
    },
    sleep: {
      loop: true,
      frames: [
        [
          p({ dy: 3, sy: 0.93, sx: 1.04, eyes: 'closed', mouth: 'o', leaf: -18, extras: ['zzz'] }),
          1000,
        ],
        [
          p({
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
        [p({ mouth: 'chew', eyes: 'closed', extras: ['berry'] }), 260],
        [p({ mouth: 'open', extras: ['berry'] }), 260],
      ],
    },
    happy: {
      loop: true,
      frames: [
        [p({ dy: -8, sy: 1.04, eyes: 'closed', mouth: 'open', leaf: 8, extras: ['heart'] }), 260],
        [p({ sy: 0.96, sx: 1.04, leaf: -6, extras: ['heart'], i: 1 }), 260],
      ],
    },
    curious: {
      loop: true,
      frames: [
        [p({ eyes: 'wide', mouth: 'o', leaf: 10, extras: ['question'] }), 550],
        [p({ eyes: 'look', mouth: 'o', leaf: -8, extras: ['question'] }), 550],
      ],
    },
    thinking: {
      loop: true,
      frames: [
        [p({ eyes: 'up', mouth: 'flat', extras: ['thought'] }), 800],
        [p({ eyes: 'up', mouth: 'flat', leaf: 6, extras: ['thought'] }), 800],
      ],
    },
    working: {
      loop: true,
      frames: [
        [p({ eyes: 'half', mouth: 'flat', extras: ['laptop'] }), 400],
        [p({ eyes: 'half', mouth: 'flat', extras: ['laptop'], i: 1 }), 400],
      ],
    },
    talking: {
      loop: true,
      frames: [
        [p({ mouth: 'open', extras: ['speech'] }), 200],
        [p({ extras: ['speech'] }), 200],
      ],
    },
    greeting: {
      loop: true,
      frames: [
        [p({ mouth: 'open', eyes: 'closed', leaf: 8, extras: ['wave', 'sparkle'] }), 320],
        [p({ leaf: -4, extras: ['wave', 'sparkle'], i: 1 }), 320],
      ],
    },
    traveling: {
      loop: true,
      frames: [
        [p({ sx: 1.06, sy: 0.95, leaf: -20, extras: ['motion'] }), 180],
        [p({ dy: -3, sx: 1.04, sy: 0.97, leaf: -24, extras: ['motion'], i: 1 }), 180],
      ],
    },
  };
}

// Stage presentation (ADR 0022): scale around the feet plus the crest part.
const STAGES = {
  baby: { scale: 0.8, crest: 'baby' },
  child: { scale: 0.9, crest: 'child' },
  adult: {
    forms: {
      bright: { scale: 1, crest: 'bright' },
      wild: { scale: 1, crest: 'wild' },
    },
  },
};

// ---------------------------------------------------------------- items

// Accessories are drawn in the body's coordinates (head top ~y 42, neck ~y 100).
const ACCESSORIES = {
  flower_crown: {
    slot: 'head',
    draw: () =>
      `<path d="M42 50 C50 42 78 42 86 50" fill="none" stroke="#5aa55a" stroke-width="3" stroke-linecap="round"/>` +
      flower(46, 47, 4, '#f7a8c4', '#f7d154', INK) +
      flower(64, 42, 4.5, '#ffffff', '#f7d154', INK) +
      flower(82, 47, 4, '#9fd8f0', '#f7d154', INK),
  },
  party_hat: {
    slot: 'head',
    draw: () =>
      `<path d="M52 48 L66 14 L80 48Z" fill="#f7d154" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/><path d="M57 36 L75 36 M60 28 L72 28" stroke="#f06b7a" stroke-width="3" stroke-linecap="round"/><circle cx="66" cy="13" r="4" fill="#f06b7a" stroke="${INK}" stroke-width="2"/>`,
  },
  beanie: {
    slot: 'head',
    draw: () =>
      `<path d="M38 52 C38 30 90 30 90 52Z" fill="#6c8ee8" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/><rect x="36" y="48" width="56" height="8" rx="4" fill="#4d6fd0" stroke="${INK}" stroke-width="2"/><circle cx="64" cy="30" r="5" fill="#f2efff" stroke="${INK}" stroke-width="2"/>`,
  },
  scarf: {
    slot: 'neck',
    draw: () =>
      `<path d="M38 100 C50 108 78 108 90 100 L90 107 C78 114 50 114 38 107Z" fill="#e2574c" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M80 106 L84 120 L76 120Z" fill="#e2574c" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  },
  bell_collar: {
    slot: 'neck',
    draw: () =>
      `<path d="M40 101 C52 108 76 108 88 101" fill="none" stroke="#8a5cc7" stroke-width="5" stroke-linecap="round"/><circle cx="64" cy="110" r="5" fill="#f7c948" stroke="${INK}" stroke-width="2"/><path d="M62 111 h4" stroke="${INK}" stroke-width="1.5"/>`,
  },
  bow_tie: {
    slot: 'neck',
    draw: () =>
      `<path d="M64 104 L50 96 L50 112Z M64 104 L78 96 L78 112Z" fill="#3fa7a0" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><circle cx="64" cy="104" r="3.5" fill="#2c7d78" stroke="${INK}" stroke-width="1.5"/>`,
  },
};

// Homes are scene backgrounds, 256x160; decorations are 48x48 and sit on DECO_SLOTS.
const HOMES = {
  home_nest: () =>
    `<rect width="256" height="160" fill="#eaf6ee"/><rect y="118" width="256" height="42" fill="#b9dfb0"/><ellipse cx="128" cy="132" rx="70" ry="14" fill="#c9a06a" stroke="#8a6a3d" stroke-width="3"/><path d="M62 128 q66 -14 132 0" fill="none" stroke="#8a6a3d" stroke-width="2"/><circle cx="214" cy="30" r="14" fill="#f7d154"/>`,
  home_burrow: () =>
    `<rect width="256" height="160" fill="#7a5a3f"/><path d="M0 60 C60 0 196 0 256 60 V160 H0Z" fill="#a47b55"/><rect y="124" width="256" height="36" fill="#6b4c33"/><circle cx="40" cy="40" r="5" fill="#c79a6a"/><circle cx="210" cy="52" r="7" fill="#c79a6a"/><path d="M110 30 h36 v26 h-36z" fill="#f2d49b" stroke="#5a3e28" stroke-width="3"/>`,
  home_treehouse: () =>
    `<rect width="256" height="160" fill="#d9eefc"/><rect x="0" y="120" width="256" height="40" fill="#b8865b"/><path d="M0 120 h256" stroke="#8a5f3c" stroke-width="4"/><path d="M20 0 v120 M236 0 v120" stroke="#8a5f3c" stroke-width="10"/><circle cx="30" cy="20" r="28" fill="#79b26a"/><circle cx="226" cy="16" r="30" fill="#6aa35c"/><rect x="104" y="24" width="48" height="36" rx="4" fill="#bfe3ff" stroke="#8a5f3c" stroke-width="4"/>`,
  home_cloud: () =>
    `<rect width="256" height="160" fill="#cfe0ff"/><ellipse cx="128" cy="150" rx="150" ry="34" fill="#ffffff"/><circle cx="50" cy="40" r="16" fill="#ffffff" opacity=".8"/><circle cx="68" cy="36" r="20" fill="#ffffff" opacity=".8"/><circle cx="200" cy="30" r="14" fill="#ffffff" opacity=".8"/><path d="M180 70 C190 40 236 40 246 70" fill="none" stroke="#f7a8c4" stroke-width="5" stroke-linecap="round"/>`,
};

const DECORATIONS = {
  deco_lamp: () =>
    `<path d="M24 6 L12 22 H36Z" fill="#f7d154" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M24 22 V42" stroke="${INK}" stroke-width="3"/><path d="M16 44 h16" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  deco_plant: () =>
    `<path d="M14 30 h20 l-3 14 h-14Z" fill="#d98b5f" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M24 30 C18 18 10 18 10 10 C18 10 22 16 24 30 C26 14 32 8 38 8 C38 18 30 20 24 30Z" fill="#5aa55a" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  deco_rug: () =>
    `<ellipse cx="24" cy="38" rx="22" ry="8" fill="#f28b82" stroke="${INK}" stroke-width="2"/><ellipse cx="24" cy="38" rx="13" ry="4" fill="none" stroke="#fff" stroke-width="2"/>`,
  deco_books: () =>
    `<rect x="8" y="22" width="10" height="22" fill="#6c8ee8" stroke="${INK}" stroke-width="2"/><rect x="18" y="18" width="10" height="26" fill="#f7d154" stroke="${INK}" stroke-width="2"/><rect x="28" y="26" width="12" height="18" transform="rotate(8 34 35)" fill="#e2574c" stroke="${INK}" stroke-width="2"/>`,
  deco_ball: () =>
    `<circle cx="24" cy="32" r="12" fill="#ffffff" stroke="${INK}" stroke-width="2"/><path d="M12 32 h24 M24 20 C18 26 18 38 24 44" fill="none" stroke="#e2574c" stroke-width="3"/>`,
  deco_picture: () =>
    `<rect x="6" y="8" width="36" height="28" fill="#fff7e6" stroke="#8a5f3c" stroke-width="4"/><path d="M10 32 L20 20 L28 28 L32 24 L40 32Z" fill="#79b26a"/><circle cx="32" cy="16" r="3" fill="#f7d154"/>`,
};

// Decoration anchor points (top-left of the 48x48 tile) in the 256x160 home scene.
const DECO_SLOTS = {
  deco_1: { x: 12, y: 96 },
  deco_2: { x: 196, y: 96 },
  deco_3: { x: 64, y: 108 },
  deco_4: { x: 148, y: 108 },
  deco_5: { x: 24, y: 40 },
  deco_6: { x: 184, y: 40 },
};

// ---------------------------------------------------------------- outputs

const outputs = new Map();
const ownedDirs = [];

function speciesOutputs(id, sp) {
  const assetDir = join(root, 'assets/pets', id);
  ownedDirs.push(join(assetDir, 'frames'), join(assetDir, 'parts'));
  const clips = clipsFor(sp);
  const states = Object.keys(clips);
  const hatchedStates = states.filter((s) => s !== 'egg' && s !== 'hatching');
  const frames = {};
  const parts = {};
  const manifest = {
    schemaVersion: 2,
    speciesId: id,
    viewBox: { width: 128, height: 128 },
    anchors: { feet: { x: 64, y: 112 }, head: { x: 64, y: 40 }, mouth: { x: 64, y: 88 } },
    credits: [
      {
        files: 'frames/',
        author: AUTHOR,
        license: LICENSE,
        source: 'scripts/generate-pet-assets.mjs',
      },
      {
        files: 'parts/',
        author: AUTHOR,
        license: LICENSE,
        source: 'scripts/generate-pet-assets.mjs',
      },
    ],
    states: {},
    transitions: {},
    stages: {},
  };
  for (const state of states) {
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
  const part = (key) => {
    const file = `parts/crest-${key}.svg`;
    parts[file] = sp.crest[key](sp.palette);
    return file;
  };
  manifest.stages = {
    baby: { scale: STAGES.baby.scale, crest: part(STAGES.baby.crest) },
    child: { scale: STAGES.child.scale, crest: part(STAGES.child.crest) },
    adult: {
      forms: Object.fromEntries(
        Object.entries(STAGES.adult.forms).map(([form, s]) => [
          form,
          { scale: s.scale, crest: part(s.crest) },
        ]),
      ),
    },
  };
  const camel = id.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
  outputs.set(join(assetDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  outputs.set(
    join(assetDir, 'CREDITS.md'),
    `# Credits: ${id}

All files in \`frames/\` and \`parts/\` are original artwork of the PetOS project, drawn
programmatically by \`scripts/generate-pet-assets.mjs\` from basic shapes. No third-party
characters, art or trademarks are used. Licence: project-owned, same terms as this repository.

Regenerate with \`pnpm assets:generate\`; never edit the SVG files by hand.
`,
  );
  for (const [file, content] of Object.entries(frames)) outputs.set(join(assetDir, file), content);
  for (const [file, content] of Object.entries(parts))
    outputs.set(join(assetDir, file), svg(content));
  outputs.set(
    join(generatedDir, `${id}.ts`),
    `// Generated by scripts/generate-pet-assets.mjs. Do not edit.
import type { AnimationManifest } from '@pet-agent/protocol';

export const ${camel}Manifest: AnimationManifest = ${JSON.stringify(manifest, null, 2)};

/** SVG markup per manifest frame file. */
export const ${camel}Frames: Readonly<Record<string, string>> = ${JSON.stringify(frames, null, 2)};

/** SVG fragments per manifest part file (filled into frame slots). */
export const ${camel}Parts: Readonly<Record<string, string>> = ${JSON.stringify(parts, null, 2)};
`,
  );
  return Object.keys(frames).length + Object.keys(parts).length;
}

function itemOutputs() {
  const dir = join(root, 'assets/items');
  ownedDirs.push(dir);
  const art = {};
  const manifest = {
    schemaVersion: 1,
    credits: [
      { files: './', author: AUTHOR, license: LICENSE, source: 'scripts/generate-pet-assets.mjs' },
    ],
    homeViewBox: { width: 256, height: 160 },
    decorationSize: 48,
    decorationSlots: DECO_SLOTS,
    items: {},
  };
  for (const [id, a] of Object.entries(ACCESSORIES)) {
    art[id] = { kind: 'accessory', slot: a.slot, svg: a.draw() };
    manifest.items[id] = { kind: 'accessory', slot: a.slot, file: `${id}.svg` };
    outputs.set(join(dir, `${id}.svg`), svg(art[id].svg));
  }
  for (const [id, draw] of Object.entries(HOMES)) {
    art[id] = { kind: 'home', svg: draw() };
    manifest.items[id] = { kind: 'home', file: `${id}.svg` };
    outputs.set(join(dir, `${id}.svg`), svg(art[id].svg, 256, 160));
  }
  for (const [id, draw] of Object.entries(DECORATIONS)) {
    art[id] = { kind: 'decoration', svg: draw() };
    manifest.items[id] = { kind: 'decoration', file: `${id}.svg` };
    outputs.set(join(dir, `${id}.svg`), svg(art[id].svg, 48, 48));
  }
  outputs.set(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  outputs.set(
    join(dir, 'CREDITS.md'),
    `# Credits: items

All SVG files in this folder are original artwork of the PetOS project, drawn programmatically
by \`scripts/generate-pet-assets.mjs\`. No third-party art or trademarks are used. Licence:
project-owned, same terms as this repository.
`,
  );
  outputs.set(
    join(generatedDir, 'items.ts'),
    `// Generated by scripts/generate-pet-assets.mjs. Do not edit.

export interface ItemArt {
  kind: 'accessory' | 'home' | 'decoration';
  /** Accessory slot inside the pet frame. */
  slot?: 'head' | 'neck';
  /** SVG fragment (accessories: pet coordinates; homes: 256x160; decorations: 48x48). */
  svg: string;
}

export const ITEM_ART: Readonly<Record<string, ItemArt>> = ${JSON.stringify(art, null, 2)};

/** Top-left corner of each decoration slot in the home scene. */
export const DECORATION_SLOTS: Readonly<Record<string, { x: number; y: number }>> = ${JSON.stringify(DECO_SLOTS, null, 2)};
`,
  );
  return Object.keys(art).length;
}

let count = 0;
for (const [id, sp] of Object.entries(SPECIES)) count += speciesOutputs(id, sp);
count += itemOutputs();

const expectedIn = (dir) =>
  new Set(
    [...outputs.keys()].filter((f) => dirname(f) === dir).map((f) => f.slice(dir.length + 1)),
  );

if (process.argv.includes('--check')) {
  const stale = [...outputs].filter(
    ([file, content]) => !existsSync(file) || readFileSync(file, 'utf8') !== content,
  );
  const extra = ownedDirs.flatMap((dir) => {
    if (!existsSync(dir)) return [];
    const want = expectedIn(dir);
    return readdirSync(dir)
      .filter((f) => !want.has(f))
      .map((f) => join(dir, f));
  });
  if (stale.length || extra.length) {
    console.error('pet assets are out of date; run pnpm assets:generate');
    for (const [file] of stale) console.error(`  stale: ${file}`);
    for (const f of extra) console.error(`  extra: ${f}`);
    process.exit(1);
  }
  console.log(`pet assets up to date (${count} drawings)`);
} else {
  for (const dir of ownedDirs) rmSync(dir, { recursive: true, force: true });
  for (const [file, content] of outputs) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  console.log(`wrote ${outputs.size} files (${count} drawings)`);
}
