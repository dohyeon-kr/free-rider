// Runs after the build and reads what search engines receive: the HTML files, without running scripts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SITE } from '../.vitepress/seo.mjs'

const dist = new URL('../.vitepress/dist/', import.meta.url)
const read = path => readFileSync(new URL(path, dist), 'utf8')
const sitemap = read('sitemap.xml')
const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => {
  const path = url.slice(SITE.length)
  return { url, html: read(/(?:^|\/)$/.test(path) ? `${path}index.html` : `${path}.html`) }
})
const one = (html, pattern, name) => {
  const found = [...html.matchAll(pattern)]
  assert.equal(found.length, 1, name)
  return found[0][1]
}

test('the sitemap lists the pages of the site and nothing else', () => {
  assert.ok(pages.length >= 28, `${pages.length} pages`)
  assert.doesNotMatch(sitemap, /<loc>[^<]*(?:404|demo|\.html)/)
})

test('each document shows the date of its own last change, here and in the sitemap', () => {
  const git = (...args) => execFileSync('git', args, { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).trim()
  // Without the full history every document gets the date of the newest commit.
  if (process.env.CI) assert.equal(git('rev-parse', '--is-shallow-repository'), 'false', 'Check out with fetch-depth: 0')
  const dates = new Map([...sitemap.matchAll(/<loc>([^<]+)<\/loc>.*?(?=<\/url>)/g)].map(([entry, url]) => [url, /<lastmod>([^<]+)</.exec(entry)?.[1]]))
  for (const { url, html } of pages) {
    const path = url.slice(SITE.length)
    if (/(?:^|\/)$/.test(path)) { assert.equal(dates.get(url), undefined, url); continue }
    const committed = Number(git('log', '-1', '--format=%at', '--', `${path}.md`)) * 1000
    if (!committed) continue // A new page that is not committed yet.
    assert.equal(Date.parse(dates.get(url)), committed, `${url} sitemap`)
    assert.equal(Date.parse(one(html, /<time datetime="([^"]+)"/g, `${url} date`)), committed, `${url} page`)
  }
})

test('every page has its own title and a heading and text without scripts', () => {
  const titles = new Set()
  for (const { url, html } of pages) {
    titles.add(one(html, /<title>([^<]+)<\/title>/g, `${url} title`))
    one(html, /<h1[^>]*>([\s\S]*?)<\/h1>/g, `${url} heading`)
    assert.ok(one(html, /<meta name="description" content="([^"]+)">/g, `${url} description`).length >= 20, url)
    assert.doesNotMatch(html, /<meta name="robots"[^>]*noindex/, url)
  }
  assert.equal(titles.size, pages.length)
})

test('every page names itself and its translation, and the translation names it back', () => {
  const urls = new Set(pages.map(page => page.url))
  const pairs = new Map(pages.map(({ url, html }) => {
    assert.equal(one(html, /<link rel="canonical" href="([^"]+)">/g, `${url} canonical`), url)
    return [url, [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(match => match.slice(1))]
  }))
  for (const [url, links] of pairs) {
    if (!links.length) continue
    assert.deepEqual(links.map(([lang]) => lang), ['ko', 'en', 'x-default'], url)
    for (const [, other] of links) {
      assert.ok(urls.has(other), other)
      assert.deepEqual(pairs.get(other), links, other)
    }
  }
})

test('the app facts are valid JSON on both home pages', () => {
  for (const path of ['index.html', 'en/index.html']) {
    const app = JSON.parse(one(read(path), /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, path))
    assert.equal(app['@type'], 'SoftwareApplication')
    assert.equal(app.offers.price, '0')
  }
})

test('the missing page and the demo frame stay out of search', () => {
  for (const path of ['404.html', 'demo/index.html']) assert.match(read(path), /<meta name="robots" content="noindex" ?\/?>/, path)
  assert.ok(!existsSync(new URL('demo/README.html', dist)))
})
