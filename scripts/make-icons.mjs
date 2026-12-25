// Draws the PNG icons from the same logo used in the interface. Run with: npm run icons
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { PATHS } from '../src/ui/icons.ts';

/** The biggest is the one of the store, which wants 16 empty pixels on each side. */
const SIZES = [[16, 0], [32, 0], [48, 0], [128, 16]];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect width="24" height="24" rx="5" fill="#263a5e"/>
  <path transform="translate(2.4 2.3) scale(.8)" fill="#eda24e" fill-rule="evenodd" d="${PATHS.logo}"/></svg>`;

const out = new URL('../public/icon/', import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const [size, margin] of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>body{margin:${margin}px}svg{display:block;width:${size - margin * 2}px}</style>${svg}`);
    await page.screenshot({ path: fileURLToPath(new URL(`${size}.png`, out)), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
