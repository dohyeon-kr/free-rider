import { LINKS } from './theme/components/landing-copy.mjs'

export const SITE = 'https://dohyeon-kr.github.io/free-rider/'

const isEnglish = page => page.startsWith('en/')
const isHome = page => /^(?:en\/)?index\.md$/.test(page)
const isMissingPage = page => page === '404.md'

/** The one address of a page. GitHub Pages also serves the same page with .html. */
export const pageUrl = page => SITE + page.replace(/(?:index)?\.md$/, '')

/** Both languages of a page. `pages` lists what the site has, so a page without a translation gets no link to one. */
export function alternates(page, pages) {
  const korean = isEnglish(page) ? page.slice(3) : page
  const english = `en/${korean}`
  if (!pages.includes(korean) || !pages.includes(english)) return []
  return [
    { lang: 'ko', url: pageUrl(korean) },
    { lang: 'en', url: pageUrl(english) },
    // Readers of any other language get the English page.
    { lang: 'x-default', url: pageUrl(english) },
  ]
}

/** Facts about the app for search engines. The version is left out: a release does not rebuild the site. */
export function softwareApplication(page, description) {
  const english = isEnglish(page)
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Free Rider',
    description,
    url: pageUrl(page),
    image: `${SITE}free-rider-og${english ? '-en' : ''}.png`,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'macOS 13 or later',
    inLanguage: ['ko', 'en'],
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    license: 'https://www.gnu.org/licenses/agpl-3.0.html',
    downloadUrl: [LINKS.armDmg, LINKS.intelDmg],
    releaseNotes: LINKS.releases,
    sameAs: LINKS.repository,
  }
}

/** Head tags that tell search engines which address, language and app a page is about. */
export function searchMeta({ relativePath: page, description }, pages) {
  if (isMissingPage(page)) return [['meta', { name: 'robots', content: 'noindex' }]]
  const head = [
    ['link', { rel: 'canonical', href: pageUrl(page) }],
    ...alternates(page, pages).map(({ lang, url }) => ['link', { rel: 'alternate', hreflang: lang, href: url }]),
  ]
  if (isHome(page)) head.push(['script', { type: 'application/ld+json' }, JSON.stringify(softwareApplication(page, description))])
  return head
}

/**
 * Adds both languages to VitePress's sitemap entries. A document keeps the date of its last commit.
 * The home pages get none: their text is in the theme, so the date of their own file would be too old.
 */
export function sitemapItems(items) {
  const pages = items.map(({ url }) => `${url.replace(/(^|\/)$/, '$1index')}.md`)
  return pages.map((page, index) => {
    const { lastmod } = items[index]
    return { url: pageUrl(page), links: alternates(page, pages), ...(lastmod && !isHome(page) && { lastmod }) }
  })
}
