import { onMounted, reactive } from 'vue'
import { LINKS } from './landing-copy.mjs'
import { readRelease } from './release.mjs'

const CACHE = 'free-rider:release'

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
