/** Browser smoke test against the built Pages site, including the real iframe renderer. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '../.vitepress/dist');
const artifacts = resolve(here, '../.vitepress/demo-artifacts');
await mkdir(artifacts, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname).replace(/^\/free-rider\/?/, '');
    let file = resolve(dist, path || 'index.html');
    if (url.pathname.endsWith('/')) file = resolve(dist, path, 'index.html');
    else if (!extname(file)) file += '.html';
    if (!file.startsWith(dist + sep)) { response.writeHead(403).end(); return; }
    const bytes = await readFile(file);
    response.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
    response.end(bytes);
  } catch { response.writeHead(404).end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `${origin}/free-rider/`;
const browser = await chromium.launch({ headless: true });
const errors = [], outgoing = [];
let page;

async function captureDemo(name) {
  // screenshot({ style }) injects a style element into EVERY frame, including
  // the app's strict style-src 'self' document. Change only the parent's nav
  // through CSSOM, and restore it even if capture fails. Never relax demo CSP.
  const navigation = page.locator('.VPNav');
  const original = await navigation.evaluateAll(nodes => nodes.map(node => ({
    value: node.style.getPropertyValue('visibility'),
    priority: node.style.getPropertyPriority('visibility'),
  })));
  await navigation.evaluateAll(nodes => nodes.forEach(node => node.style.setProperty('visibility', 'hidden', 'important')));
  try {
    await page.getByTestId('renderer-demo').screenshot({ path: resolve(artifacts, name) });
  } finally {
    await navigation.evaluateAll((nodes, saved) => nodes.forEach((node, index) => {
      const previous = saved[index];
      if (previous?.value) node.style.setProperty('visibility', previous.value, previous.priority);
      else node.style.removeProperty('visibility');
    }), original);
  }
}

/** Opens, reloads, goes back to and links into a home page, and checks where it stands once its screens have started. */
async function checkScroll(context, width, height, path) {
  const visitor = await context.newPage();
  await visitor.setViewportSize({ width, height });
  const settle = async () => {
    await visitor.locator('.landing iframe.is-ready').first().waitFor();
    // Long enough for the opening request, which starts 700 ms after the screen is ready.
    await visitor.waitForTimeout(1600);
    return visitor.evaluate(() => Math.round(scrollY));
  };
  const near = (actual, expected, name) => assert.ok(Math.abs(actual - expected) <= 2, `${width}px /${path} ${name}: ${actual}, expected ${expected}`);
  const away = async () => { await visitor.locator('.openapi a.more').evaluate(link => link.click()); await visitor.locator('.VPDoc h1').waitFor(); };
  const back = async () => { await visitor.goBack(); await visitor.locator('.landing').waitFor(); };

  await visitor.goto(base + path);
  near(await settle(), 0, 'opened');
  await visitor.reload();
  near(await settle(), 0, 'reloaded at the top');
  await away(); await back();
  near(await settle(), 0, 'back to the top');

  await visitor.evaluate(() => scrollTo(0, 500));
  near(await settle(), 500, 'scrolled');
  await visitor.reload();
  // On any page, VitePress scrolls to 0 on load while the browser restores the old position, so either may win.
  const reloaded = await settle();
  near(reloaded, reloaded > 250 ? 500 : 0, 'reloaded further down');
  await visitor.evaluate(() => scrollTo(0, 500));
  near(await settle(), 500, 'scrolled again');
  await away(); await back();
  near(await settle(), 500, 'back to further down');

  // App screens load next to the Ride section. None load near the download section.
  for (const [id, screens] of [['ride-title', true], ['download', false]]) {
    await visitor.goto('about:blank');
    await visitor.goto(`${base}${path}#${id}`);
    await visitor.locator('.landing').waitFor();
    await (screens ? settle() : visitor.waitForTimeout(1600));
    const top = await visitor.locator(`#${id}`).evaluate(section => Math.round(section.getBoundingClientRect().top));
    // VitePress leaves up to 134px above the target for its navigation bar.
    assert.ok(top >= 0 && top <= 136, `${width}px /${path} opened at #${id}: ${top}px from the top`);
  }
  await visitor.close();
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: 'reduce' });
  context.on('page', current => {
    current.on('pageerror', error => errors.push(error.message));
    current.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    current.on('request', request => {
      try {
        if (request.frame().parentFrame() && !request.url().startsWith(origin)) outgoing.push(request.url());
      } catch { /* No frame for service worker requests. */ }
    });
  });
  // The landing's release lookup is not part of the demo; keep CI deterministic.
  await context.route('https://api.github.com/repos/dohyeon-kr/free-rider/releases/latest', route => route.fulfill({ contentType: 'application/json', body: '{"assets":[]}' }));
  page = await context.newPage();
  await page.goto(base);
  await page.getByTestId('renderer-demo').scrollIntoViewIfNeeded();
  const frame = page.frameLocator('[data-demo-frame]');
  await frame.locator('html[data-demo-ready="true"]').waitFor();
  assert.equal(await page.locator('[data-demo-frame]').count(), 1);
  assert.equal(await page.locator('.hero h1').innerText(), '맥용 오픈소스 API 클라이언트');
  // The first request sends itself once, so the screen opens with an answer in it.
  await frame.locator('.response-body').filter({ hasText: 'rider@example.test' }).waitFor();

  await page.getByTestId('demo-scenario-login').click();
  await frame.locator('textarea[aria-label="Request body"]').fill('{"email":"playground@example.test","password":"demo-only"}');
  await frame.locator('#sendRequest').click();
  await frame.locator('.response-body').filter({ hasText: 'playground@example.test' }).waitFor();
  await captureDemo('desktop-login.png');

  await page.getByTestId('demo-scenario-profile').click();
  await frame.locator('.request-heading strong').filter({ hasText: 'Profile' }).waitFor();
  await frame.locator('#sendRequest').click();
  await frame.locator('.response-body').filter({ hasText: 'playground@example.test' }).waitFor();
  assert.match(await frame.locator('.response-tools .metrics').innerText(), /^200/);

  await page.getByTestId('demo-scenario-orders').click();
  await frame.locator('.request-heading strong').filter({ hasText: 'Orders' }).waitFor();
  const queryValue = frame.locator('.request-content input').filter({ visible: true });
  // Locate the actual value by its current contents instead of depending on table column order.
  const inputs = await queryValue.all();
  let limit;
  for (const input of inputs) if (await input.inputValue() === '2') { limit = input; break; }
  assert.ok(limit, 'The seeded limit query row should be visible');
  await limit.fill('1');
  await frame.locator('#sendRequest').click();
  await frame.locator('.response-body').filter({ hasText: 'FR-1042' }).waitFor();
  const orders = JSON.parse(await frame.locator('.response-body').innerText());
  assert.equal(orders.data.length, 1);
  await captureDemo('desktop-orders.png');

  await frame.locator('#requestUrl').fill('https://example.com/orders');
  await frame.locator('#sendRequest').click();
  await frame.locator('.response-body').filter({ hasText: 'demo_origin_only' }).waitFor();
  assert.deepEqual(outgoing, []);

  await page.getByTestId('demo-reset').click();
  await frame.locator('html[data-demo-ready="true"]').waitFor();
  await page.getByTestId('demo-scenario-profile').click();
  await frame.locator('.request-heading strong').filter({ hasText: 'Profile' }).waitFor();
  await frame.locator('#sendRequest').click();
  await frame.locator('.response-body').filter({ hasText: 'unauthorized' }).waitFor();

  await page.locator('.openapi a.more').click();
  await page.waitForURL('**/guide/openapi-sync');
  // VitePress changes history before its async route finishes rendering.
  // Wait for the old landing to unmount before requesting the next navigation.
  await page.locator('.VPDoc h1').waitFor();
  await page.getByTestId('renderer-demo').waitFor({ state: 'detached' });
  await page.goBack();
  await page.waitForURL(base);
  await page.getByTestId('renderer-demo').waitFor({ state: 'visible' });
  await page.getByTestId('renderer-demo').scrollIntoViewIfNeeded();
  await page.frameLocator('[data-demo-frame]').locator('html[data-demo-ready="true"]').waitFor();
  assert.equal(await page.locator('[data-demo-frame]').count(), 1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('renderer-demo').scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No page horizontal overflow at 390px');
  assert.ok(await page.frameLocator('[data-demo-frame]').locator('html').evaluate(element => element.scrollWidth <= window.innerWidth + 1), 'No iframe document overflow at 390px');
  // Coming back starts the demo over, and its first request sends itself again.
  await page.frameLocator('[data-demo-frame]').locator('.response-body').filter({ hasText: 'demo-token' }).waitFor();
  await captureDemo('mobile.png');

  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.goto(`${base}en/`);
  await page.getByTestId('renderer-demo').scrollIntoViewIfNeeded();
  await page.frameLocator('[data-demo-frame]').locator('html[data-demo-ready="true"]').waitFor();
  assert.match(await page.getByTestId('demo-scenario-login').innerText(), /Log in/);
  assert.equal(await page.locator('.hero h1').innerText(), 'An open source API client for macOS');
  assert.doesNotMatch(await page.locator('.landing').innerText(), /[가-힣]/);
  // Every app screen below the first one loads on its own and plays its main step.
  for (const [view, result] of [['spec', '.sync-change[open]'], ['git', '#dialog[open]'], ['ride', 'text=PASSED']]) {
    const screen = page.locator(`iframe[src*="view=${view}"]`);
    await page.locator(`.feature.${view === 'spec' ? 'openapi' : view}`).scrollIntoViewIfNeeded();
    await screen.scrollIntoViewIfNeeded();
    await screen.contentFrame().locator(result).first().waitFor();
    assert.doesNotMatch(await screen.contentFrame().locator('body').innerText(), /[가-힣]/, `${view} screen is in English`);
  }
  await captureDemo('english.png');

  // The app screens load inside the page and must not move it.
  for (const [width, height] of [[390, 760], [1440, 900]]) for (const path of ['', 'en/']) await checkScroll(context, width, height, path);
  assert.deepEqual(errors, [], 'No browser errors');
  assert.deepEqual(outgoing, [], 'The embedded renderer made no external requests');
  await writeFile(resolve(artifacts, 'result.json'), JSON.stringify({ passed: true, checks: ['real renderer bootstrap', 'login JSON edit', 'token handoff', 'query edit', 'unauthorized response', 'external URL blocked', 'reset isolation', 'client-side navigation', '390px mobile', 'English copy', 'OpenAPI, Git and Ride screens', 'page scroll position', 'zero browser errors', 'no external demo requests'] }, null, 2));
  console.log('PASS: renderer demo desktop/mobile/English smoke checks');
} catch (error) {
  if (page) await page.screenshot({ path: resolve(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(resolve(artifacts, 'failure.json'), JSON.stringify({ error: error.stack, errors, outgoing }, null, 2));
  throw error;
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
