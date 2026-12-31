#!/usr/bin/env node
// Renders the web app icons (ADR 0033) from the project's own pet artwork.
// Needs Playwright with Chromium, which is not a project dependency; run it only
// after changing the art, the PNG files are committed.
//
// Usage: node scripts/generate-web-icons.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const art = (file) => readFileSync(join(root, 'assets/pets/sprout', file), 'utf8');
const pet = art('frames/idle-1.svg');
const app = join(root, 'apps/web');
mkdirSync(join(app, 'public/icons'), { recursive: true });

// `pet` = share of the icon the drawing fills. Maskable icons may be cut to a
// circle of 80 %, and iOS rounds the corners itself, so those are full squares.
const ICONS = [
  { file: 'public/icons/icon-192.png', size: 192, pet: 0.84, radius: 0.22 },
  { file: 'public/icons/icon-512.png', size: 512, pet: 0.84, radius: 0.22 },
  { file: 'public/icons/icon-maskable-512.png', size: 512, pet: 0.66, radius: 0 },
  { file: 'src/app/apple-icon.png', size: 180, pet: 0.8, radius: 0 },
  { file: 'src/app/icon.png', size: 48, pet: 0.92, radius: 0.22 },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const icon of ICONS) {
  await page.setViewportSize({ width: icon.size, height: icon.size });
  // The drawing sits low in its frame (y 40 to 122 of 128): lift it to the middle.
  await page.setContent(`<style>
    body { margin: 0; background: transparent }
    div { width: 100vw; height: 100vh; display: grid; place-items: center; overflow: hidden;
      background: linear-gradient(160deg, #8f78ff, #5a3be0); border-radius: ${icon.radius * 100}% }
    svg { width: ${icon.pet * 100 * 1.2}vw; height: auto; transform: translateY(-13%) }
  </style><div>${pet}</div>`);
  await page.screenshot({
    path: join(app, icon.file),
    omitBackground: icon.radius > 0,
  });
}
await browser.close();
