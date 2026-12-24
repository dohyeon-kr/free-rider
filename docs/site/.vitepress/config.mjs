import { defineConfig } from 'vitepress'
import { BRAND_ICONS, BRAND_LOGO, prepareBrandAssets } from './brand.mjs'
import { outlineLifecycleGuard } from './outline-lifecycle.mjs'
import { pageText } from './page-text.mjs'
import { SITE, pageUrl, searchMeta, sitemapItems } from './seo.mjs'

const base = '/free-rider/'
prepareBrandAssets()

/** Link previews in the language of the page being shared. */
function socialMeta({ relativePath, title, description }) {
  const english = relativePath.startsWith('en/')
  const home = /^(?:en\/)?index\.md$/.test(relativePath)
  const heading = home ? `Free Rider: ${title}` : `${title} | Free Rider`
  const summary = description || (english
    ? 'A free, open-source API client for macOS with no account and no server.'
    : '계정과 서버 없이 쓰는 무료 오픈소스 macOS API 클라이언트')
  const image = `${SITE}free-rider-og${english ? '-en' : ''}.png`
  const alt = english ? 'The Free Rider request screen with a sample response' : '샘플 요청에 응답이 온 Free Rider 요청 화면'
  return [
    ['meta', { property: 'og:url', content: pageUrl(relativePath) }],
    ['meta', { property: 'og:locale', content: english ? 'en_US' : 'ko_KR' }],
    ['meta', { property: 'og:title', content: heading }],
    ['meta', { property: 'og:description', content: summary }],
    ['meta', { property: 'og:image', content: image }],
    ['meta', { property: 'og:image:type', content: 'image/png' }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { property: 'og:image:alt', content: alt }],
    ['meta', { name: 'twitter:title', content: heading }],
    ['meta', { name: 'twitter:description', content: summary }],
    ['meta', { name: 'twitter:image', content: image }],
    ['meta', { name: 'twitter:image:alt', content: alt }]
  ]
}

export default defineConfig({
  title: 'Free Rider',
  base,
  lastUpdated: true,
  appearance: 'dark',
  cleanUrls: true,
  // Notes for contributors, not a page of the site.
  srcExclude: ['demo/README.md'],
  sitemap: { hostname: SITE, transformItems: sitemapItems },
  vite: { plugins: [outlineLifecycleGuard()] },
  head: [
    ...BRAND_ICONS.map(({ size, path }) => ['link', { rel: 'icon', type: 'image/png', sizes: `${size}x${size}`, href: `${base}${path.slice(1)}` }]),
    ['meta', { name: 'theme-color', content: '#f8f9f8', media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'theme-color', content: '#0c0e0f', media: '(prefers-color-scheme: dark)' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Free Rider' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }]
  ],
  transformPageData: pageData => pageText(pageData.relativePath),
  transformHead: ({ pageData, siteConfig }) => [...socialMeta(pageData), ...searchMeta(pageData, siteConfig.pages)],
  locales: {
    root: {
      label: '한국어',
      lang: 'ko-KR',
      description: '모든 기능을 무료로 공개하는 오픈소스 로컬 우선 API 클라이언트',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/guide/getting-started', activeMatch: '^/guide/' },
          { text: 'API Reference', link: '/reference/script-api', activeMatch: '^/reference/' },
          { text: 'Development', link: '/development' },
          { text: 'Open Source', link: '/license' },
          { text: 'Releases', link: 'https://github.com/dohyeon-kr/free-rider/releases' }
        ],
        sidebar: {
          '/guide/': [
            {
              text: '사용 방법',
              items: [
                { text: '시작하기', link: '/guide/getting-started' },
                { text: '요청과 저장', link: '/guide/requests' },
                { text: '환경변수와 스크립트', link: '/guide/variables-and-scripts' },
                { text: '동시 요청', link: '/guide/concurrent-requests' },
                { text: 'Ride', link: '/guide/collection-runner' },
                { text: '터미널과 CI', link: '/guide/cli' },
                { text: 'OpenAPI 동기화', link: '/guide/openapi-sync' },
                { text: 'Mock Server', link: '/guide/mock-server' },
                { text: 'Git 연동', link: '/guide/git' },
                { text: 'MCP 서버', link: '/guide/mcp' }
              ]
            },
            {
              text: '상황별 안내',
              items: [
                { text: '맥에서 SSE 테스트하기', link: '/guide/test-sse' },
                { text: '맥에서 WebSocket 테스트하기', link: '/guide/test-websocket' },
                { text: '계정 없는 API 클라이언트', link: '/guide/no-account' }
              ]
            }
          ],
          '/reference/': [
            {
              text: 'API 레퍼런스',
              items: [
                { text: '스크립트 API', link: '/reference/script-api' },
                { text: 'Ride 테스트', link: '/reference/tests' },
                { text: '실행 규칙과 제한', link: '/reference/execution' }
              ]
            }
          ],
          '/development': [
            {
              text: '개발',
              items: [
                { text: '개발과 문서 빌드', link: '/development' },
                { text: '오픈소스와 라이선스', link: '/license' },
                { text: '개발자 GitHub', link: 'https://github.com/dohyeon2' }
              ]
            }
          ],
          '/license': [
            {
              text: '오픈소스',
              items: [
                { text: '오픈소스와 라이선스', link: '/license' },
                { text: '개발과 문서 빌드', link: '/development' },
                { text: '개발자 GitHub', link: 'https://github.com/dohyeon2' }
              ]
            }
          ]
        },
        editLink: {
          pattern: 'https://github.com/dohyeon-kr/free-rider/edit/main/docs/site/:path',
          text: 'GitHub에서 이 페이지 수정'
        },
        docFooter: { prev: '이전', next: '다음' },
        lastUpdated: { text: '마지막 수정' },
        darkModeSwitchLabel: '테마',
        lightModeSwitchTitle: '라이트 테마로 전환',
        darkModeSwitchTitle: '다크 테마로 전환',
        sidebarMenuLabel: '메뉴',
        returnToTopLabel: '맨 위로',
        langMenuLabel: '언어 변경',
        navMenuLabel: '주요 탐색',
        mobileMenuLabel: '메뉴',
        extraMenuLabel: '더 보기',
        skipToContentLabel: '본문으로 건너뛰기',
        notFound: {
          title: '페이지를 찾을 수 없어요',
          quote: '주소가 바뀌었거나 없는 페이지예요.',
          linkText: '처음으로 돌아가기',
          linkLabel: '처음으로 돌아가기'
        },
        outline: { level: [2, 3], label: '이 페이지에서' },
        footer: {
          message: '모든 기능이 무료인 오픈소스, AGPL-3.0-only',
          copyright: 'Free Rider · 개발자 <a href="https://github.com/dohyeon2" target="_blank" rel="noreferrer">@dohyeon2</a>'
        }
      }
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      description: 'An all-free, open-source, local-first API client that works without a server or account',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/en/guide/getting-started', activeMatch: '^/en/guide/' },
          { text: 'API Reference', link: '/en/reference/script-api', activeMatch: '^/en/reference/' },
          { text: 'Development', link: '/en/development' },
          { text: 'Open Source', link: '/en/license' },
          { text: 'Releases', link: 'https://github.com/dohyeon-kr/free-rider/releases' }
        ],
        sidebar: {
          '/en/guide/': [
            {
              text: 'Guide',
              items: [
                { text: 'Getting Started', link: '/en/guide/getting-started' },
                { text: 'Requests and Saving', link: '/en/guide/requests' },
                { text: 'Environment, Vars, Interceptors', link: '/en/guide/variables-and-scripts' },
                { text: 'Concurrent requests', link: '/en/guide/concurrent-requests' },
                { text: 'Ride', link: '/en/guide/collection-runner' },
                { text: 'Terminal and CI', link: '/en/guide/cli' },
                { text: 'OpenAPI Sync', link: '/en/guide/openapi-sync' },
                { text: 'Mock Server', link: '/en/guide/mock-server' },
                { text: 'Git Integration', link: '/en/guide/git' },
                { text: 'MCP Server', link: '/en/guide/mcp' }
              ]
            },
            {
              text: 'How-to',
              items: [
                { text: 'Test SSE on Mac', link: '/en/guide/test-sse' },
                { text: 'Test WebSocket on Mac', link: '/en/guide/test-websocket' },
                { text: 'An API Client Without an Account', link: '/en/guide/no-account' }
              ]
            }
          ],
          '/en/reference/': [
            {
              text: 'API Reference',
              items: [
                { text: 'Script API', link: '/en/reference/script-api' },
                { text: 'Ride Tests', link: '/en/reference/tests' },
                { text: 'Execution Rules and Limits', link: '/en/reference/execution' }
              ]
            }
          ],
          '/en/development': [
            {
              text: 'Development',
              items: [
                { text: 'Development and Docs Build', link: '/en/development' },
                { text: 'Open Source and License', link: '/en/license' },
                { text: 'Developer GitHub', link: 'https://github.com/dohyeon2' }
              ]
            }
          ],
          '/en/license': [
            {
              text: 'Open Source',
              items: [
                { text: 'Open Source and License', link: '/en/license' },
                { text: 'Development and Docs Build', link: '/en/development' },
                { text: 'Developer GitHub', link: 'https://github.com/dohyeon2' }
              ]
            }
          ]
        },
        editLink: {
          pattern: 'https://github.com/dohyeon-kr/free-rider/edit/main/docs/site/:path',
          text: 'Edit this page on GitHub'
        },
        docFooter: { prev: 'Previous', next: 'Next' },
        lastUpdated: { text: 'Last updated' },
        langMenuLabel: 'Change language',
        notFound: {
          title: 'Page not found',
          quote: 'The address may have changed, or the page no longer exists.',
          linkText: 'Go to the home page',
          linkLabel: 'Go to the home page'
        },
        outline: { level: [2, 3], label: 'On this page' },
        footer: {
          message: 'All free and open source, AGPL-3.0-only',
          copyright: 'Free Rider · Developer <a href="https://github.com/dohyeon2" target="_blank" rel="noreferrer">@dohyeon2</a>'
        }
      }
    }
  },
  themeConfig: {
    // The logo includes the name.
    siteTitle: false,
    logo: { ...BRAND_LOGO, alt: 'Free Rider' },
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '검색', buttonAriaLabel: '문서 검색' },
              modal: {
                displayDetails: '자세히 보기',
                resetButtonTitle: '검색어 지우기',
                backButtonTitle: '검색 닫기',
                noResultsText: '검색 결과가 없어요',
                footer: {
                  selectText: '선택', selectKeyAriaLabel: '엔터',
                  navigateText: '이동', navigateUpKeyAriaLabel: '위쪽 화살표', navigateDownKeyAriaLabel: '아래쪽 화살표',
                  closeText: '닫기', closeKeyAriaLabel: 'ESC'
                }
              }
            }
          }
        }
      }
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/dohyeon-kr/free-rider', ariaLabel: 'Free Rider GitHub' }
    ]
  }
})
