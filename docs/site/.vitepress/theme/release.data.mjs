import { LINKS } from './components/landing-copy.mjs'
import { readRelease } from './components/release.mjs'

/** The release that is latest when the site is built. The page checks again when it opens. */
export default {
  async load() {
    try {
      const response = await fetch(LINKS.releaseApi, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) })
      if (response.ok) return readRelease(await response.json())
    } catch { /* The release page is next. */ }
    try {
      // Shared build machines run out of API calls. The release page redirects to the tag without that limit.
      const page = await fetch(LINKS.releases, { method: 'HEAD', signal: AbortSignal.timeout(6000) })
      return readRelease({ tag_name: /\/releases\/tag\/([^/]+)$/.exec(page.url)?.[1] })
    } catch { return readRelease(null) }
  },
}
