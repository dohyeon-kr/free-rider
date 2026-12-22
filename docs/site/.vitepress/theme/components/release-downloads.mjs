import { onMounted, reactive } from 'vue'
import { LINKS } from './landing-copy.mjs'

/** Links start at the releases page and sharpen to the matching DMG once GitHub answers. */
export function useReleaseDownloads() {
  const downloads = reactive({ arm: LINKS.releases, intel: LINKS.releases })
  onMounted(async () => {
    try {
      const response = await fetch(LINKS.releaseApi, { headers: { Accept: 'application/vnd.github+json' } })
      if (!response.ok) return
      const { assets = [] } = await response.json()
      const find = pattern => assets.find(asset => pattern.test(asset.name))?.browser_download_url
      downloads.arm = find(/mac-arm64\.dmg$/i) ?? downloads.arm
      downloads.intel = find(/mac-x64\.dmg$/i) ?? downloads.intel
    } catch { /* The releases page remains a working fallback. */ }
  })
  return downloads
}
