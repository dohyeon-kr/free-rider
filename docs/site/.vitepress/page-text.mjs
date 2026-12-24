// Titles and descriptions for search results and link previews, in the language of the page.
// They live here, not in the pages, so editing one does not change a document's "last updated" date.
// A page that is not listed uses its own front matter or heading.
const PAGES = {
  'guide/getting-started': {
    ko: {
      title: '맥에 설치하고 첫 API 요청 보내기',
      description: 'Free Rider를 Homebrew나 DMG로 맥에 설치하고, 계정을 만들지 않고 첫 API 요청을 보내는 방법이에요.',
    },
    en: {
      title: 'Install on Mac and Send Your First API Request',
      description: 'Install Free Rider on macOS with Homebrew or a DMG, then send your first API request without creating an account.',
    },
  },
  'guide/requests': {
    ko: {
      title: 'HTTP, SSE, WebSocket 요청 보내기',
      description: '맥에서 HTTP, SSE, WebSocket 요청을 만들어 보내고 응답을 비교하는 방법이에요. curl 명령을 붙여 넣고, 파일을 첨부하고, 인증을 설정할 수 있어요.',
    },
    en: {
      title: 'Send HTTP, SSE and WebSocket Requests',
      description: 'Create and send HTTP, SSE and WebSocket requests on your Mac and compare responses. Paste a curl command, attach files and set up auth.',
    },
  },
  'guide/variables-and-scripts': {
    ko: {
      title: 'API 요청에 환경변수와 스크립트 쓰기',
      description: 'dev, staging, prod마다 다른 값을 환경변수로 나누고, .env 파일을 연결하고, 요청 전과 응답 후에 스크립트를 실행하는 방법이에요.',
    },
    en: {
      title: 'Environment Variables and Scripts for API Requests',
      description: 'Keep separate values for dev, staging and prod, link a .env file, and run scripts before a request or after a response.',
    },
  },
  'guide/collection-runner': {
    ko: {
      title: 'API 요청을 순서대로 실행하기: Ride',
      description: '로그인부터 조회까지 이어지는 API 요청을 코스로 저장하고, 차례로 실행해 결과를 확인하는 방법이에요. 앞 응답의 값을 다음 요청에 써요.',
    },
    en: {
      title: 'Run API Requests in Order with Ride',
      description: 'Save a flow such as login, then fetch, as a Course. Run its API requests in order, pass values between them and see each result.',
    },
  },
  'guide/cli': {
    ko: {
      title: '터미널과 GitHub Actions에서 API 테스트 실행하기',
      description: '저장한 API 요청 코스를 앱 없이 npx로 실행하는 방법이에요. 종료 코드와 JSON, JUnit 보고서로 CI에서 결과를 확인해요.',
    },
    en: {
      title: 'Run API Tests in the Terminal and GitHub Actions',
      description: 'Run saved API requests with npx, without the app. Check the result in CI with exit codes and JSON or JUnit reports.',
    },
  },
  'guide/openapi-sync': {
    ko: {
      title: 'OpenAPI 변경 검토하고 골라서 반영하기',
      description: 'OpenAPI 3.x 파일이나 URL을 연결해 바뀐 엔드포인트와 Breaking Change를 확인하고, 고른 것만 API 요청에 반영하는 방법이에요.',
    },
    en: {
      title: 'Review OpenAPI Changes Before You Apply Them',
      description: 'Connect an OpenAPI 3.x file or URL, see changed endpoints and breaking changes, and apply only the ones you select to your API requests.',
    },
  },
  'guide/mock-server': {
    ko: {
      title: '로컬 Mock Server로 일부 API만 가짜 응답 주기',
      description: '고른 엔드포인트는 OpenAPI로 만든 가짜 응답을 주고, 나머지는 실제 서버로 보내는 로컬 Mock Server 사용법이에요. 지연과 오류도 흉내 내요.',
    },
    en: {
      title: 'Local Mock Server That Mocks Only Some Endpoints',
      description: 'Return OpenAPI-based mock responses for the endpoints you pick and forward the rest to the real API. Simulate delays and errors too.',
    },
  },
  'guide/git': {
    ko: {
      title: 'API 컬렉션을 Git으로 관리하기',
      description: 'API 컬렉션을 파일 하나로 저장하고, 바뀐 내용을 확인한 뒤 커밋하는 방법이에요. 환경 값과 비밀값은 공유 파일에 넣지 않아요.',
    },
    en: {
      title: 'Keep API Collections in Git',
      description: 'Save an API collection as one file, review the diff and commit it. Environment values and secrets stay out of the shared file.',
    },
  },
  'guide/mcp': {
    ko: {
      title: 'MCP로 Claude Code, Codex에서 API 요청 보내기',
      description: 'Claude Code, Codex, Cursor를 Free Rider의 MCP 서버에 연결해 API 요청을 만들고 보내는 방법이에요. 비밀값은 가리고, 지우기와 커밋은 앱에서 먼저 물어요.',
    },
    en: {
      title: 'MCP Server: Send API Requests from Claude Code and Codex',
      description: 'Connect Claude Code, Codex or Cursor to Free Rider over MCP to create and send API requests. Secrets are hidden, and deletes and commits ask first.',
    },
  },
  'guide/concurrent-requests': {
    ko: {
      title: '같은 API 요청을 동시에 여러 개 보내기',
      description: '같은 API 요청을 최대 100개까지 동시에 보내 쿠폰, 결제, 재고가 두 번 처리되는지 확인하는 방법이에요. 모두 1,000개까지 이어서 보내며 느려지는지도 봐요.',
    },
    en: {
      title: 'Send the Same API Request Many Times at Once',
      description: 'Send up to 100 copies of an API request at once to see whether a coupon, payment or stock change happens twice, or keep sending to see if it slows down.',
    },
  },
  'guide/test-sse': {
    ko: {
      title: '맥에서 SSE 응답 테스트하기',
      description: '테스트 서버를 띄우고 SSE 이벤트를 맥 앱과 curl로 받아 보는 방법이에요. 끊긴 뒤 이어 받는지 확인하고, 이벤트가 안 오거나 몰려 올 때 볼 곳도 정리했어요.',
    },
    en: {
      title: 'Test an SSE Response on Mac',
      description: 'Start a test server and receive Server-Sent Events in a Mac app and with curl. Check that the stream resumes, and fix events that never arrive or arrive late.',
    },
  },
  'guide/test-websocket': {
    ko: {
      title: '맥에서 WebSocket 연결 테스트하기',
      description: '테스트 서버에 WebSocket으로 연결해 메시지를 주고받고, 끊긴 이유와 종료 코드를 확인하는 방법이에요. 맥 앱, wscat, curl로 따라 해요.',
    },
    en: {
      title: 'Test a WebSocket Connection on Mac',
      description: 'Connect to a test WebSocket server, exchange messages and see why a connection closed. Follow along in a Mac app, or with wscat and curl.',
    },
  },
  'guide/no-account': {
    ko: {
      title: '로그인 없이 쓰는 맥용 API 클라이언트',
      description: '계정 없는 API 클라이언트는 데이터를 어디에 저장하고 언제 인터넷에 접속할까요? Free Rider의 저장 파일과 접속하는 곳, 계정이 없어서 안 되는 일을 정리했어요.',
    },
    en: {
      title: 'An API Client for Mac Without an Account',
      description: 'Where an API client without an account keeps your data and when it goes online: the files Free Rider saves, the places it connects to and what you give up.',
    },
  },
  'reference/script-api': {
    ko: {
      title: '스크립트 API: req, res, ctx',
      description: '요청 전과 응답 후에 실행하는 스크립트에서 쓰는 req, res, ctx 객체를 예시와 함께 정리했어요.',
    },
    en: {
      title: 'Script API: req, res and ctx',
      description: 'The req, res and ctx objects you can use in scripts that run before a request or after a response, with examples.',
    },
  },
  'reference/tests': {
    ko: {
      title: 'API 테스트 시나리오와 PASS, FAIL 기준',
      description: '저장한 API 요청을 원하는 순서로 묶어 테스트하는 방법과 PASS, FAIL을 정하는 기준이에요.',
    },
    en: {
      title: 'API Test Scenarios and PASS or FAIL Rules',
      description: 'Put saved API requests in the order you want, run them as one test scenario, and see what makes a step PASS or FAIL.',
    },
  },
  'reference/execution': {
    ko: {
      title: '요청 실행 규칙과 제한',
      description: 'Free Rider가 API 요청을 보낼 때 적용하는 규칙이에요. 변수 치환, 30초 제한 시간, 10MB 응답 제한, 리디렉션 처리를 정리했어요.',
    },
    en: {
      title: 'Request Execution Rules and Limits',
      description: 'The rules Free Rider applies when it sends an API request: variable substitution, the 30-second timeout, the 10 MB response limit and redirects.',
    },
  },
  'development': {
    ko: {
      title: '소스에서 실행하고 빌드하기',
      description: 'Free Rider를 소스에서 실행하고, 테스트하고, macOS용으로 빌드하는 방법과 문서 사이트를 만드는 방법이에요.',
    },
    en: {
      title: 'Run and Build from Source',
      description: 'Run Free Rider from source, run its tests, build it for macOS and build the documentation site.',
    },
  },
  'license': {
    ko: {
      title: 'AGPL-3.0 라이선스와 무료 정책',
      description: 'Free Rider는 AGPL-3.0-only 오픈소스예요. 공식 기능을 모두 무료로 제공하는 정책과 라이선스 조건을 설명해요.',
    },
    en: {
      title: 'AGPL-3.0 License and Free Policy',
      description: 'Free Rider is open source under AGPL-3.0-only. Read the license terms and the policy that keeps every official feature free.',
    },
  },
}

export function pageText(page) {
  const english = page.startsWith('en/')
  return PAGES[page.replace(/^en\//, '').replace(/\.md$/, '')]?.[english ? 'en' : 'ko']
}
