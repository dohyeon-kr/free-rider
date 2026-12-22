// Every visible landing string, one complete set per locale. `display` strings use
// the subset display font: after editing one, rebuild it (see fonts/README.md).
const REPOSITORY = 'https://github.com/dohyeon-kr/free-rider'

export const LINKS = Object.freeze({
  repository: REPOSITORY,
  releases: `${REPOSITORY}/releases/latest`,
  releaseApi: 'https://api.github.com/repos/dohyeon-kr/free-rider/releases/latest',
  license: `${REPOSITORY}/blob/main/LICENSE`,
  sponsor: 'https://fairy.hada.io/@free-rider',
})

export const BREW_INSTALL = `brew tap dohyeon-kr/free-rider ${REPOSITORY}.git
brew install --cask dohyeon-kr/free-rider/free-rider`

export const LANDING_COPY = Object.freeze({
  ko: {
    display: {
      hero: ['공짜로 타는', 'API 클라이언트'],
      gate: '통행료 0원',
      road: '시승',
      demo: '설치 전에 시승해 보세요',
      ride: '코스를 짜고 한 번에 Ride',
      spec: '바뀐 명세에서 고른 것만 반영해요',
      git: '커밋되는 파일은 하나예요',
      mcp: 'AI 에이전트도 같은 길로 달려요',
      sign: ['Mock Server', '환경변수와 스크립트', '요청과 저장', 'Ride 테스트'],
      toll: '통행료 0원',
      lanes: ['Apple Silicon', 'Intel', 'Homebrew'],
    },
    hero: {
      lead: 'API 요청을 만들고 보내고 이어서 실행하는 macOS 앱이에요. 계정도 서버도 필요 없고, 모든 기능이 무료예요.',
      primary: 'Apple Silicon용 다운로드',
      intel: 'Intel용 다운로드',
      guide: '사용 방법',
      gateTag: '전 차종',
    },
    demo: { lead: '앱의 요청 화면을 그대로 옮겨 왔어요. 로그인을 보내면 받은 토큰이 다음 요청으로 이어져요.' },
    ride: {
      lead: '저장한 요청을 순서대로 놓으면 코스가 돼요. 앞 요청에서 받은 값은 뒤 요청에서 바로 쓰고, 하나가 실패하면 거기서 멈추게 할 수 있어요.',
      run: 'Ride 실행', running: '실행 중', waiting: '대기', course: '회원 주문 확인', example: '예시 코스',
      status: { idle: '실행할 준비가 됐어요.', running: '요청을 순서대로 보내고 있어요.', done: '요청 4개가 모두 통과했어요.' },
      steps: [
        { method: 'POST', name: '로그인', path: '/auth/login', status: 200 },
        { method: 'GET', name: '내 프로필', path: '/users/me', status: 200 },
        { method: 'POST', name: '주문 만들기', path: '/orders', status: 201 },
        { method: 'GET', name: '주문 목록', path: '/orders', status: 200 },
      ],
      more: 'Ride 자세히 보기',
    },
    spec: {
      lead: 'OpenAPI 3.x 파일이나 URL을 연결하면 변경 목록부터 보여줘요. 고르기 전에는 요청이 바뀌지 않아요.',
      points: ['기존 호출을 깨뜨릴 수 있는 변경에는 BREAKING이 붙어요.', '직접 고친 값과 부딪히면 어느 쪽을 쓸지 물어봐요.', '삭제는 선택이 꺼진 채로 나와요.'],
      more: 'OpenAPI 동기화 알아보기',
      example: '예시 명세',
      heading: '명세 변경 검토', breaking: count => `Breaking Change ${count}개 감지`,
      kinds: { added: '추가', updated: '수정', removed: '삭제' },
      conflict: '충돌 1개', resolved: '해결됨', impact: '호환성 영향',
      columns: ['이전 명세', '현재 요청', '새 명세'],
      choose: '처리 방식 선택', keep: '현재 값 유지', take: '명세 값 반영',
      conflictLabel: 'query.limit 충돌 해결', include: id => `${id} 반영`,
      selected: count => `${count}개 선택`, blocked: ' · 충돌 처리 방식을 선택하세요.',
      apply: '선택 반영', applied: count => `${count}개를 반영했어요. 예시라서 바뀐 파일은 없어요.`, again: '다시 해보기',
      reasons: { status: '필수 query 파라미터 status이(가) 추가됩니다.', removed: '작업 DELETE /sessions이(가) 명세에서 제거됩니다.' },
      added: '새 요청이 컬렉션에 추가돼요.',
    },
    git: {
      lead: '컬렉션 전체가 open-api.collection.json 하나에 담겨요. 앱에서 달라진 줄을 확인하고 바로 커밋하세요.',
      excluded: '공유 파일에 들어가지 않는 것',
      excludedItems: ['환경변수 실제 값', '로컬 파일 경로', '전역 스크립트', '복원용 백업'],
      note: 'Push와 Pull은 쓰던 Git 도구로 하면 돼요.',
      more: 'Git 연동 알아보기',
      example: '예시 변경', diff: '컬렉션 변경 내용', removedLine: '삭제된 줄', addedLine: '추가된 줄',
      branch: '브랜치', message: '커밋 메시지', messageValue: '주문 목록을 v2로 변경',
    },
    mcp: {
      lead: '앱에서 MCP를 켠 뒤, 쓰던 에이전트에 이 프롬프트를 붙여 넣으세요. 요청 조회와 수정, 실행, OpenAPI 반영, 코스 Ride를 맡길 수 있어요.',
      note: 'MCP는 기본으로 꺼져 있고, 켜도 이 Mac 안에서만 연결돼요.',
      more: 'MCP 설정 알아보기',
      figure: 'Codex, Claude Code, Gemini CLI, Cursor가 MCP로 Free Rider에 연결되고, Free Rider가 API로 요청을 보내는 흐름',
      app: '내 Mac의 워크스페이스', api: '내 API',
    },
    sign: {
      label: '그 밖의 방면',
      items: [
        { text: '고른 경로만 가짜 응답으로 바꾸고 나머지는 실제 서버로 보내요.', link: '/guide/mock-server' },
        { text: '환경마다 다른 값을 넣고, 요청 앞뒤에서 스크립트를 실행해요.', link: '/guide/variables-and-scripts' },
        { text: '파일 첨부부터 인증까지 요청을 만들고 저장하는 방법이에요.', link: '/guide/requests' },
        { text: '응답이 기대한 값인지 요청마다 확인해요.', link: '/reference/tests' },
      ],
    },
    toll: {
      lead: 'Pro, Team, Enterprise 같은 유료 등급이 없어요. 공식 기능은 모두 무료이고, 후원해도 따로 열리는 기능은 없어요.',
      lanes: ['M 시리즈 Mac', 'Intel Mac', '터미널에서 설치'],
      download: 'DMG 다운로드', copy: '명령 복사', copied: '복사했어요', copyFailed: '직접 선택해 복사하세요',
      requirement: 'macOS 13 Ventura 이상',
      github: 'GitHub에서 코드 보기', sponsor: '후원하기', license: 'AGPL-3.0 오픈소스',
      brewLabel: 'Homebrew 설치 명령',
    },
  },
  en: {
    display: {
      hero: ['The API client', 'you ride for free'],
      gate: 'Toll $0',
      road: 'Test ride',
      demo: 'Take a test ride before you install',
      ride: 'Plan a course, then Ride it',
      spec: 'You pick which spec changes get in',
      git: 'One file goes into the commit',
      mcp: 'Your AI agent takes the same road',
      sign: ['Mock Server', 'Variables and scripts', 'Requests and saving', 'Ride tests'],
      toll: 'Toll $0',
      lanes: ['Apple Silicon', 'Intel', 'Homebrew'],
    },
    hero: {
      lead: 'A macOS app for building API requests, sending them, and running them in order. No account, no server, and every feature is free.',
      primary: 'Download for Apple Silicon',
      intel: 'Download for Intel',
      guide: 'Read the guide',
      gateTag: 'All vehicles',
    },
    demo: { lead: 'This is the app’s own request screen. Send Login first and its token carries over to the next request.' },
    ride: {
      lead: 'Put saved requests in order and you have a course. Values from one response feed the next request, and you can stop at the first failure.',
      run: 'Run Ride', running: 'Running', waiting: 'Waiting', course: 'Check a member’s order', example: 'Example course',
      status: { idle: 'Ready to run.', running: 'Sending the requests in order.', done: 'All 4 requests passed.' },
      steps: [
        { method: 'POST', name: 'Log in', path: '/auth/login', status: 200 },
        { method: 'GET', name: 'My profile', path: '/users/me', status: 200 },
        { method: 'POST', name: 'Create order', path: '/orders', status: 201 },
        { method: 'GET', name: 'List orders', path: '/orders', status: 200 },
      ],
      more: 'More about Ride',
    },
    spec: {
      lead: 'Connect an OpenAPI 3.x file or URL and you get a list of changes first. Your requests stay as they are until you choose.',
      points: ['Changes that can break existing calls are marked BREAKING.', 'If a change collides with your own edit, you decide which value stays.', 'Deletions start out unchecked.'],
      more: 'More about OpenAPI sync',
      example: 'Example',
      heading: 'Review spec changes', breaking: count => `${count} breaking changes found`,
      kinds: { added: 'Added', updated: 'Updated', removed: 'Removed' },
      conflict: '1 conflict', resolved: 'Resolved', impact: 'Compatibility impact',
      columns: ['Old spec', 'Your request', 'New spec'],
      choose: 'Choose a value', keep: 'Keep current value', take: 'Use spec value',
      conflictLabel: 'Resolve the query.limit conflict', include: id => `Apply ${id}`,
      selected: count => `${count} selected`, blocked: ' · Resolve the conflict to continue.',
      apply: 'Apply selected', applied: count => `Applied ${count} changes. This is an example, so no files changed.`, again: 'Try again',
      reasons: { status: 'Required query parameter status is added.', removed: 'Operation DELETE /sessions is removed from the spec.' },
      added: 'A new request is added to the collection.',
    },
    git: {
      lead: 'The whole collection lives in open-api.collection.json. Check the changed lines in the app and commit them right there.',
      excluded: 'Left out of the shared file',
      excludedItems: ['real environment values', 'local file paths', 'global scripts', 'restore backups'],
      note: 'Push and pull with the Git tool you already use.',
      more: 'More about Git integration',
      example: 'Example', diff: 'Collection changes', removedLine: 'Removed line', addedLine: 'Added line',
      branch: 'Branch', message: 'Commit message', messageValue: 'Move order list to v2',
    },
    mcp: {
      lead: 'Turn on MCP in the app, then paste this prompt into the agent you already use. It can read, edit and send requests, apply OpenAPI changes, and Ride a course.',
      note: 'MCP is off by default and only accepts connections from this Mac.',
      more: 'More about MCP setup',
      figure: 'Codex, Claude Code, Gemini CLI and Cursor connect to Free Rider over MCP, and Free Rider sends requests to your API',
      app: 'Workspace on your Mac', api: 'Your API',
    },
    sign: {
      label: 'Other directions',
      items: [
        { text: 'Fake the paths you pick and pass everything else to the real server.', link: '/en/guide/mock-server' },
        { text: 'Swap values per environment and run scripts around each request.', link: '/en/guide/variables-and-scripts' },
        { text: 'Build and save requests, from file uploads to authentication.', link: '/en/guide/requests' },
        { text: 'Check each response against what you expect.', link: '/en/reference/tests' },
      ],
    },
    toll: {
      lead: 'There is no Pro, Team or Enterprise tier. Every official feature is free, and sponsoring never unlocks anything extra.',
      lanes: ['M-series Macs', 'Intel Macs', 'Install from Terminal'],
      download: 'Download DMG', copy: 'Copy commands', copied: 'Copied', copyFailed: 'Select the text to copy it',
      requirement: 'macOS 13 Ventura or later',
      github: 'View the code on GitHub', sponsor: 'Sponsor', license: 'AGPL-3.0 open source',
      brewLabel: 'Homebrew install commands',
    },
  },
})

export function landingLocale(lang = 'ko') {
  return String(lang).startsWith('en') ? 'en' : 'ko'
}

/** Characters the display font has to contain. */
export function displayCharacters() {
  const text = Object.values(LANDING_COPY).map(copy => Object.values(copy.display).flat().join('')).join('')
  return [...new Set(text + '0123456789')].sort().join('')
}
