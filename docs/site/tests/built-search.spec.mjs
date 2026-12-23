// Runs after the build and reads what search engines receive: the HTML files, without running scripts.
import assert from 'node:assert/strict'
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
  assert.doesNotMatch(sitemap, /<lastmod>/)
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
