import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { test } from 'node:test'
import { BRAND_ICONS, BRAND_LOGO, prepareBrandAssets } from '../.vitepress/brand.mjs'

const sourceDir = fileURLToPath(new URL('../../../build/icon-source/', import.meta.url))
const published = [...Object.values(BRAND_LOGO), ...BRAND_ICONS.map(icon => icon.path)]

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'free-rider-brand-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('documentation uses the exact logo files of the app, without re-encoding', t => {
  const publicDir = temporaryDirectory(t)
  prepareBrandAssets({ publicDir })
  prepareBrandAssets({ publicDir })
  for (const path of published) {
    assert.deepEqual(readFileSync(join(publicDir, path)), readFileSync(join(sourceDir, path.split('/').pop())), path)
  }
})

test('every app icon size is a transparent PNG of that size', () => {
  for (const size of [16, 32, 64, 128, 256, 512, 1024]) {
    const icon = readFileSync(join(sourceDir, `app-icon-${size}.png`))
    assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(icon.readUInt32BE(16), size)
    assert.equal(icon.readUInt32BE(20), size)
    assert.equal(icon[25], 6, `${size}: RGBA`)
  }
})

test('a missing logo file fails instead of silently shipping a broken image', t => {
  const publicDir = temporaryDirectory(t)
  assert.throws(() => prepareBrandAssets({ sourceDir: temporaryDirectory(t), publicDir }), /ENOENT/)
  assert.deepEqual(readdirSync(publicDir), [])
})

test('non-PNG input fails before writing a public asset', t => {
  const brokenDir = temporaryDirectory(t)
  const publicDir = temporaryDirectory(t)
  cpSync(sourceDir, brokenDir, { recursive: true })
  writeFileSync(join(brokenDir, 'app-icon-32.png'), 'not a PNG')
  assert.throws(() => prepareBrandAssets({ sourceDir: brokenDir, publicDir }), /not a PNG/)
  assert.deepEqual(readdirSync(publicDir), [])
})
