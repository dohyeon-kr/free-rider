/**
 * Draws the two link preview images from the built demo: the page's own title and the live
 * app screen after its first response. Run after `npm run build`, then commit the PNG files.
 */
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const site = fileURLToPath(new URL('..', import.meta.url));
const dist = resolve(site, '.vitepress/dist'), origin = 'https://free-rider.test';
const fonts = resolve(site, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2');
const html = lang => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url(/geist.woff2); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; overflow: hidden; background: #0c0e0f; color: #edf0ee; font-family: Geist; }
header { display: flex; align-items: center; gap: 12px; padding: 44px 60px 0; font-size: 24px; font-weight: 600; }
header img { width: 40px; height: 40px; object-fit: contain; }
h1 { padding: 22px 60px 34px; font-size: 57px; font-weight: 550; line-height: 1.08; letter-spacing: -.04em; white-space: nowrap; }
iframe { display: block; width: 1202px; height: 720px; margin-left: 60px; border: 1px solid #262b2c; transform: scale(.9); transform-origin: 0 0; }
</style><header><img src="/free-rider-app-icon.png" alt="">Free Rider</header><h1>An open source API client for macOS</h1>
<iframe src="/demo/index.html?lang=${lang}"></iframe>`;

const browser = await chromium.launch();
try {
  for (const [lang, name] of [['ko', 'free-rider-og.png'], ['en', 'free-rider-og-en.png']]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' });
    await page.route(`${origin}/**`, route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html(lang) });
      if (pathname === '/geist.woff2') return route.fulfill({ path: fonts });
      return route.fulfill({ path: resolve(dist, `.${pathname}`), ...(extname(pathname) === '.mjs' ? { contentType: 'text/javascript' } : {}) });
    });
    await page.goto(`${origin}/`);
    const app = page.frameLocator('iframe');
    await app.locator('html[data-demo-ready="true"]').waitFor();
    await app.locator('#sendRequest').click();
    await app.locator('.response-body').filter({ hasText: 'demo-token' }).waitFor();
    await page.mouse.move(0, 0);
    await app.locator('body').evaluate(() => document.activeElement?.blur());
    await page.evaluate(() => document.body.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(site, 'public', name) });
    await page.close();
  }
} finally { await browser.close(); }
