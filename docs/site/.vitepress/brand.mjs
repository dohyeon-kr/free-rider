import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BRAND_LOGO = { light: '/brand/lockup-light.svg', dark: '/brand/lockup-dark.svg' }
/** 16 and 32 are fitted to whole pixels; the last one is for large bookmarks and search results. */
export const BRAND_ICONS = [16, 32, 256].map(size => ({ size, path: `/brand/app-icon-${size}.png` }))

// Copy the same checked-in files as the desktop app uses, unchanged. This also runs on Linux
// for GitHub Pages; unlike prepare-icon.cjs, no macOS icon tools are needed.
export function prepareBrandAssets({
  sourceDir = fileURLToPath(new URL('../../../build/icon-source/', import.meta.url)),
  publicDir = fileURLToPath(new URL('../public/', import.meta.url))
} = {}) {
  const files = [...Object.values(BRAND_LOGO), ...BRAND_ICONS.map(icon => icon.path)].map(path => {
    const data = readFileSync(join(sourceDir, path.split('/').pop()))
    if (path.endsWith('.png') && data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error(`${path} is not a PNG`)
    }
    return [join(publicDir, path), data]
  })
  for (const [outputPath, data] of files) {
    mkdirSync(dirname(outputPath), { recursive: true })
    if (!existsSync(outputPath) || !readFileSync(outputPath).equals(data)) writeFileSync(outputPath, data)
  }
}
