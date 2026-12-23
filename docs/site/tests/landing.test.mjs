import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BREW_INSTALL, LANDING_COPY, LINKS, landingLocale } from '../.vitepress/theme/components/landing-copy.mjs'
import { pair } from '../.vitepress/theme/components/data-morph.mjs'
import { readRelease } from '../.vitepress/theme/components/release.mjs'
import { MESSAGES, RELAY } from '../.vitepress/theme/components/sample-text.mjs'
import { createDemoClient, createWorkspace } from '../demo/client.mjs'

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

test('install, sponsor and source links stay on the landing', () => {
  const landing = read('.vitepress/theme/components/LandingHome.vue')
  for (const link of ['LINKS.repository', 'LINKS.sponsor', 'LINKS.license', 'BREW_INSTALL', 'release.arm', 'release.intel']) assert.ok(landing.includes(link), link)
  assert.equal(LINKS.sponsor, 'https://fairy.hada.io/@free-rider')
  assert.match(BREW_INSTALL, /^brew tap dohyeon-kr\/free-rider https:\/\/github\.com\/dohyeon-kr\/free-rider\.git\nbrew install --cask dohyeon-kr\/free-rider\/free-rider$/)
})

test('proof links to this repository point at files that exist', () => {
  for (const href of Object.values(LINKS)) {
    const file = href.split('/blob/main/')[1]
    if (file) assert.ok(existsSync(new URL(`../../../${file}`, import.meta.url)), file)
  }
})

test('release details come from GitHub and fall back to its stable download names', () => {
  const release = readRelease({ tag_name: 'v1.2.3', published_at: '2026-01-02T03:04:05Z', assets: [
    { name: 'Free-Rider-mac-arm64.dmg', browser_download_url: 'arm' }, { name: 'Free-Rider-mac-x64.dmg', browser_download_url: 'intel' }] })
  assert.deepEqual(release, { version: '1.2.3', date: '2026-01-02', arm: 'arm', intel: 'intel' })
  for (const answer of [null, {}, { assets: [] }, { message: 'API rate limit exceeded' }, { tag_name: '<b>', published_at: 1, assets: [null] }]) {
    assert.deepEqual(readRelease(answer), { version: '', date: '', arm: LINKS.armDmg, intel: LINKS.intelDmg })
  }
})

test('the letters on the page are the ones the demo sends and answers', async () => {
  const joined = lines => lines.join('').replace(/\s/g, '')
  const workspace = createWorkspace(), [collection] = workspace.collections
  const client = createDemoClient({ delay: 0 })
  for (const request of collection.requests) {
    const { request: sent, response } = MESSAGES[request.id]
    assert.ok(sent[0].startsWith(`${request.method} /`), sent[0])
    for (const line of [...sent, ...response]) assert.ok(line.length <= 46, `Too long for a phone: ${line}`)
    const answer = await client.send(structuredClone(request), collection.environments[0], collection)
    assert.equal(response[0], `HTTP/1.1 ${answer.status}`)
    const body = response.slice(response.indexOf('') + 1)
    for (const [, value] of joined(body).matchAll(/:("[^"]+"|\d+)/g)) assert.ok(joined([answer.body]).includes(value), `${request.id}: ${value}`)
  }
  assert.equal(JSON.parse(RELAY.response.slice(1).join('')).data.length, 2)
  const diff = JSON.stringify(JSON.parse(read('demo/samples.json'))).replaceAll('\\"', '"')
  for (const line of RELAY.git.filter(line => /^[+-]/.test(line))) assert.ok(diff.includes(line.slice(2).replace(/,$/, '')), line)
})

test('a figure keeps every character of the text it turns into', () => {
  const steps = Object.values(RELAY)
  for (let index = 1; index < steps.length; index++) {
    const drawn = pair(steps[index - 1], steps[index]).filter(move => move.to).map(move => move.to.char).join('')
    assert.equal(drawn, steps[index].join('').replaceAll(' ', ''))
  }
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
