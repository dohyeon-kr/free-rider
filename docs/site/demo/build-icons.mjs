/**
 * Draws build/icon-source/app-icon-*.png from the SVG files beside them. 16 and 32 have
 * their own drawings, fitted to whole pixels. Run after changing the logo, then commit the PNG files.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const source = fileURLToPath(new URL('../../../build/icon-source/', import.meta.url));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const size of [16, 32, 64, 128, 256, 512, 1024]) {
    const svg = await readFile(`${source}app-icon${size <= 32 ? `-${size}` : ''}.svg`, 'utf8');
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body { margin: 0; } svg { display: block; width: ${size}px; height: ${size}px; }</style>${svg}`);
    await page.screenshot({ path: `${source}app-icon-${size}.png`, omitBackground: true });
  }
} finally { await browser.close(); }
