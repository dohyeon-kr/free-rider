import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageText } from '../.vitepress/page-text.mjs'
import { SITE, alternates, pageUrl, searchMeta, sitemapItems, softwareApplication } from '../.vitepress/seo.mjs'

const PAGES = ['index.md', 'en/index.md', 'guide/git.md', 'en/guide/git.md', 'guide/only-korean.md']
const links = (head, rel) => head.filter(([tag, attributes]) => tag === 'link' && attributes.rel === rel).map(([, attributes]) => attributes)

test('each page has one address, without .html or index', () => {
  assert.equal(pageUrl('index.md'), SITE)
  assert.equal(pageUrl('en/index.md'), `${SITE}en/`)
  assert.equal(pageUrl('en/guide/git.md'), `${SITE}en/guide/git`)
})

test('both languages of a page name the same pair', () => {
  const expected = [{ lang: 'ko', url: `${SITE}guide/git` }, { lang: 'en', url: `${SITE}en/guide/git` }, { lang: 'x-default', url: `${SITE}en/guide/git` }]
  assert.deepEqual(alternates('guide/git.md', PAGES), expected)
  assert.deepEqual(alternates('en/guide/git.md', PAGES), expected)
  assert.deepEqual(alternates('guide/only-korean.md', PAGES), [])
})

test('a missing page is kept out of search and names no address', () => {
  assert.deepEqual(searchMeta({ relativePath: '404.md' }, PAGES), [['meta', { name: 'robots', content: 'noindex' }]])
})

test('only the home pages describe the app', () => {
  const home = searchMeta({ relativePath: 'en/index.md', description: 'About' }, PAGES)
  assert.equal(home.filter(([tag]) => tag === 'script').length, 1)
  assert.equal(links(home, 'canonical')[0].href, `${SITE}en/`)
  assert.equal(searchMeta({ relativePath: 'guide/git.md' }, PAGES).filter(([tag]) => tag === 'script').length, 0)
})

test('the app description holds facts only', () => {
  const app = softwareApplication('index.md', '설명')
  assert.equal(app.offers.price, '0')
  for (const unknown of ['aggregateRating', 'review', 'softwareVersion', 'interactionStatistic']) assert.ok(!(unknown in app), unknown)
})

test('the sitemap lists absolute addresses with both languages, and dates for documents only', () => {
  const items = sitemapItems([{ url: '', lastmod: 1 }, { url: 'en/', lastmod: 1 }, { url: 'guide/git', lastmod: 2 }, { url: 'en/guide/git', lastmod: 3 }])
  assert.deepEqual(items.map(item => item.url), [SITE, `${SITE}en/`, `${SITE}guide/git`, `${SITE}en/guide/git`])
  assert.deepEqual(items.map(item => item.lastmod), [undefined, undefined, 2, 3])
  for (const item of items) assert.equal(item.links.length, 3)
})

test('titles and descriptions are in the language of the page', () => {
  assert.match(pageText('guide/git.md').title, /[가-힣]/)
  for (const text of Object.values(pageText('en/guide/git.md'))) assert.doesNotMatch(text, /[가-힣]/)
  assert.equal(pageText('guide/not-listed.md'), undefined)
})
