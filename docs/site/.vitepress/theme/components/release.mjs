import { onMounted, reactive } from 'vue'
import { LINKS } from './landing-copy.mjs'

const CACHE = 'free-rider:release'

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
/** Starts from the build's answer and catches up when a newer release is out. */
export function useRelease(built) {
  const release = reactive({ ...built })
  onMounted(async () => {
    try {
      const kept = sessionStorage.getItem(CACHE)
      if (kept) { Object.assign(release, JSON.parse(kept)); return }
    } catch { /* Storage can be off. */ }
    try {
      const response = await fetch(LINKS.releaseApi, { headers: { Accept: 'application/vnd.github+json' } })
      if (!response.ok) return
      const latest = readRelease(await response.json())
      if (!latest.version) return
      Object.assign(release, latest)
      sessionStorage.setItem(CACHE, JSON.stringify(latest))
    } catch { /* The build's answer stays. */ }
  })
  return release
}
