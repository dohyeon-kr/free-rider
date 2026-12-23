// Every visible landing string. Section titles, labels and buttons are English on both pages;
// the page title and the sentences that explain them follow the page's language.
const REPOSITORY = 'https://github.com/dohyeon-kr/free-rider'
const FILE = `${REPOSITORY}/blob/main`

export const LINKS = Object.freeze({
  repository: REPOSITORY,
  releases: `${REPOSITORY}/releases/latest`,
  releaseApi: 'https://api.github.com/repos/dohyeon-kr/free-rider/releases/latest',
  // GitHub keeps these two names pointed at the newest release.
  armDmg: `${REPOSITORY}/releases/latest/download/Free-Rider-mac-arm64.dmg`,
  intelDmg: `${REPOSITORY}/releases/latest/download/Free-Rider-mac-x64.dmg`,
  armSums: `${REPOSITORY}/releases/latest/download/SHA256SUMS-arm64.txt`,
  intelSums: `${REPOSITORY}/releases/latest/download/SHA256SUMS-x64.txt`,
  license: `${FILE}/LICENSE`,
  price: `${FILE}/ALL_FREE.md`,
  storage: `${FILE}/src/modules/workspace/index.cjs`,
  network: `${FILE}/src/modules/mcp/server.cjs`,
  tests: `${REPOSITORY}/actions/workflows/macos.yml`,
  signing: `${FILE}/.github/workflows/macos.yml`,
  sponsor: 'https://fairy.hada.io/@free-rider',
})

export const BREW_INSTALL = `brew tap dohyeon-kr/free-rider ${REPOSITORY}.git
brew install --cask dohyeon-kr/free-rider/free-rider`

const copy = {
  ko: {
    title: '맥용 오픈소스 API 클라이언트',
    lead: 'HTTP, SSE, WebSocket 요청을 보내고 응답에서 받은 값을 다음 요청에 써요. 워크스페이스는 내 Mac에 암호화해서 저장해요.',
    demo: {
      note: '샘플 데이터를 넣은 실제 앱 화면이고, 여기서 하는 작업은 브라우저 밖으로 나가지 않아요.',
      loading: '앱 화면을 불러오고 있어요.', failed: '앱 화면을 불러오지 못했어요. Reset을 눌러 주세요.',
      ready: '실제 앱 화면이에요. Send를 눌러 보세요.', sending: '샘플 요청을 보내고 있어요.',
      loginDone: '토큰을 저장했어요. Get profile을 골라 Send를 눌러 보세요.',
      profile: '토큰이 연결됐어요. Send를 누르면 프로필이 나와요.',
      unauthorized: 'Log in을 먼저 보내세요. 받은 토큰을 이 요청에서 써요.',
      orders: 'Params에서 limit을 바꾸고 Send를 눌러 보세요.',
      success: '응답이 왔어요. 값을 바꿔 다시 보내 보세요.', error: '샘플 오류예요. 요청을 고쳐 다시 보내 보세요.',
      cancelled: '요청을 취소했어요.', removed: '샘플 요청이 삭제됐어요. Reset을 누르면 다시 나와요.',
      frame: 'Free Rider 앱의 요청 화면',
    },
    openapi: { body: 'OpenAPI 3.x 파일이나 URL을 연결해 바뀐 점과 BREAKING 표시를 확인하고, 체크한 항목만 적용해요.', frame: 'Free Rider 앱의 OpenAPI 변경 검토 화면' },
    git: { body: '환경 값과 Auth에 직접 적은 비밀값을 비운 open-api.collection.json 파일을 만들고, diff를 보여 준 뒤 커밋해요.', frame: 'Free Rider 앱의 Git 커밋 화면' },
    ride: { body: 'Ride는 저장한 HTTP 요청을 순서대로 실행해 상태와 시간을 보여 주고, 첫 실패에서 멈출 수도 있어요.', frame: 'Free Rider 앱의 Ride 실행 화면' },
    mcp: { body: 'Claude Code, Codex 같은 에이전트가 실패한 요청의 원인을 찾고, 말로 Ride를 만들고, 서버 코드로 컬렉션을 만들어요.', off: '처음부터 켜져 있고 언제든 끌 수 있어요. 이 Mac에서만 연결되고, 비밀값은 가려서 보내요.' },
    proof: {
      body: '항목마다 직접 확인할 수 있는 링크를 달았어요.',
      version: '최신 릴리스를 GitHub에서 읽어 와요', source: 'GitHub에 공개되어 있어요', price: '무료이고 유료 요금제가 없어요',
      storage: '내 Mac에 암호화해서 저장해요', network: 'MCP와 Mock Server는 127.0.0.1에서만 연결을 받아요',
      secrets: 'Git으로 공유하는 파일에는 넣지 않아요', tests: '모든 pull request에서 실행해요', signing: 'Developer ID 서명과 Apple 공증을 거쳐야 배포돼요',
    },
    guides: { requests: 'HTTP, SSE, WebSocket 요청을 보내요.', variables: '환경별로 값을 정하고 켜거나 꺼요. 요청 전과 응답 후에 스크립트도 실행해요.', mock: '고른 경로는 가짜 응답을 주고, 나머지는 실제 서버로 보내요.', tests: '상태 코드가 400 미만이고 스크립트 오류가 없으면 PASS예요.' },
    download: { body: '공식 기능은 모두 무료이고, 유료 요금제는 없어요.', silicon: 'M 시리즈 Mac용이에요', intel: 'Intel 프로세서 Mac용이에요', brew: '터미널에서 cask로 설치해요.', copyFailed: '복사하지 못했어요. 텍스트를 선택해서 직접 복사해 주세요.' },
  },
  en: {
    title: 'An open source API client for macOS',
    lead: 'Send HTTP, SSE and WebSocket requests and reuse response values in the next one. Your workspace is saved encrypted on your Mac.',
    demo: {
      note: 'This is the real app screen with sample data, and nothing you do here leaves your browser.',
      loading: 'Loading the app screen.', failed: 'The app screen could not load. Press Reset.',
      ready: 'This is the live app screen. Press Send.', sending: 'Sending the sample request.',
      loginDone: 'Token saved. Select Get profile, then press Send.',
      profile: 'The token is connected. Press Send to see the profile.',
      unauthorized: 'Send Log in first. This request uses the token it returns.',
      orders: 'Change limit in Params, then press Send.',
      success: 'Response received. Change a value and send again.', error: 'This is a sample error. Fix the request and send again.',
      cancelled: 'Request cancelled.', removed: 'A sample request was deleted. Press Reset to bring it back.',
      frame: 'The request screen of the Free Rider app',
    },
    openapi: { body: 'Connect an OpenAPI 3.x file or URL, check what changed and what is BREAKING, then apply only what you tick.', frame: 'The OpenAPI review screen of the Free Rider app' },
    git: { body: 'The app writes open-api.collection.json with environment values and Auth secrets left blank, shows the diff and commits it.', frame: 'The Git commit screen of the Free Rider app' },
    ride: { body: 'Ride runs saved HTTP requests with status and time for each, and can stop at the first failure.', frame: 'The Ride screen of the Free Rider app' },
    mcp: { body: 'Claude Code, Codex and other agents can find why a request failed, build a Ride from words, and make a collection from server code.', off: 'It is on from the start and you can turn it off any time. Only this Mac can connect, and secrets stay hidden.' },
    proof: {
      body: 'Each row links to where you can confirm it.',
      version: 'Read from the latest GitHub release', source: 'Public repository on GitHub', price: 'Free, with no paid tier',
      storage: 'Encrypted on your Mac', network: 'MCP and Mock Server listen only on 127.0.0.1',
      secrets: 'Left out of the shared Git file', tests: 'Run on every pull request', signing: 'Developer ID signing and Apple notarization required to publish',
    },
    guides: { requests: 'Send HTTP, SSE and WebSocket requests.', variables: 'Set values per environment, switch them on or off, and run scripts before a request or after a response.', mock: 'Fake the paths you pick and pass everything else to the real server.', tests: 'A request passes when its status is below 400 and its scripts run without errors.' },
    download: { body: 'Every official feature is free, and there is no paid tier.', silicon: 'M-series Macs', intel: 'Macs with Intel processors', brew: 'Install the cask from your terminal.', copyFailed: 'Copy failed. Select the text and copy it.' },
  },
}
export const LANDING_COPY = Object.freeze(copy)
export const landingLocale = lang => String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'ko'
