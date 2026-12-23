import { LINKS } from './landing-copy.mjs'

/** What the page shows about a release. Anything GitHub does not answer stays empty or generic. */
export function readRelease(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  const find = pattern => assets.find(asset => pattern.test(asset?.name ?? ''))?.browser_download_url
  const version = /^v?\d+\.\d+\.\d+/.test(release?.tag_name ?? '') ? release.tag_name.replace(/^v/, '') : ''
  const date = /^\d{4}-\d{2}-\d{2}/.exec(release?.published_at ?? '')?.[0] ?? ''
  return {
    version, date,
    arm: find(/mac-arm64\.dmg$/i) ?? LINKS.armDmg,
    intel: find(/mac-x64\.dmg$/i) ?? LINKS.intelDmg,
  }
}
