import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BREW_INSTALL, LANDING_COPY, LINKS, displayCharacters, landingLocale } from '../.vitepress/theme/components/landing-copy.mjs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const shape = value => Array.isArray(value) ? value.map(shape)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shape(child)]))
    : typeof value
const strings = value => typeof value === 'function' ? [value('1')]
  : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [String(value)]

test('both home pages render the same landing with a complete set of copy', () => {
  assert.deepEqual(shape(LANDING_COPY.ko), shape(LANDING_COPY.en))
  for (const page of ['index.md', 'en/index.md']) assert.match(read(page), /<LandingHome \/>/)
  assert.equal(landingLocale('ko-KR'), 'ko')
  assert.equal(landingLocale('en-US'), 'en')
})

test('English copy contains no Korean', () => {
  for (const text of strings(LANDING_COPY.en)) assert.doesNotMatch(text, /[ㄱ-ㅎㅏ-ㅣ가-힣]/, text)
})

test('the display font subset covers every display string', () => {
  const available = new Set(read('fonts/display-characters.txt').trimEnd())
  const missing = [...displayCharacters()].filter(character => !available.has(character))
  assert.deepEqual(missing, [], 'Rebuild it with fonts/build-display-font.mjs')
})

test('install, sponsor and source links stay on the landing', () => {
  const toll = read('.vitepress/theme/components/TollPlaza.vue')
  for (const link of ['LINKS.repository', 'LINKS.sponsor', 'LINKS.license', 'BREW_INSTALL', 'downloads.arm', 'downloads.intel']) assert.ok(toll.includes(link), link)
  assert.equal(LINKS.sponsor, 'https://fairy.hada.io/@free-rider')
  assert.match(BREW_INSTALL, /^brew tap dohyeon-kr\/free-rider https:\/\/github\.com\/dohyeon-kr\/free-rider\.git\nbrew install --cask dohyeon-kr\/free-rider\/free-rider$/)
})

test('social images match the type and size their meta tags declare', () => {
  const config = read('.vitepress/config.mjs')
  const declared = property => config.match(new RegExp(`'${property}', content: '([^']+)'`))?.[1]
  assert.equal(declared('og:image:type'), 'image/png')
  for (const name of ['free-rider-og.png', 'free-rider-og-en.png']) {
    const image = readFileSync(new URL(`../public/${name}`, import.meta.url))
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(String(image.readUInt32BE(16)), declared('og:image:width'))
    assert.equal(String(image.readUInt32BE(20)), declared('og:image:height'))
  }
})
