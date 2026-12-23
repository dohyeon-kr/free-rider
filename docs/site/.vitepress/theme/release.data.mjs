import { LINKS } from './components/landing-copy.mjs'
import { readRelease } from './components/release.mjs'

/** The release that is latest when the site is built. The page checks again when it opens. */
export default {
  async load() {
    try {
      const response = await fetch(LINKS.releaseApi, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) })
      return readRelease(response.ok ? await response.json() : null)
    } catch { return readRelease(null) }
  },
}
