<img width="1200" height="630" alt="샘플 요청에 응답이 온 Free Rider 요청 화면" src="docs/site/public/free-rider-og.png" />

# Free Rider

**HTTP, SSE, WebSocket API를 테스트하는 무료 오픈소스 맥용 API 클라이언트예요.** 계정 없이 쓰고, OpenAPI 변경을 검토하고, 컬렉션을 Git으로 관리해요.

**A free, open source API client for Mac.** Test HTTP, SSE and WebSocket APIs without an account, review OpenAPI changes and keep collections in Git. The app is in English and Korean. [Read the docs in English](https://dohyeon-kr.github.io/free-rider/en/).

서버·계정 없이 사용하는 macOS용 Electron API 클라이언트입니다. HTTP, SSE, WebSocket 요청, 환경별 변수, 컬렉션 Interceptors, OpenAPI 변경 검토와 선택 반영, Ride, 동시 요청, Mock Server, 로컬 Git 작업, MCP 서버를 제공합니다. 화면은 한국어와 영어를 지원합니다.

- 문서: https://dohyeon-kr.github.io/free-rider/ (영어: https://dohyeon-kr.github.io/free-rider/en/)
- 릴리즈: https://github.com/dohyeon-kr/free-rider/releases

문서 사이트 첫 화면에서는 샘플 데이터를 넣은 실제 앱 화면을 브라우저로 써 볼 수 있습니다.

## All Free

**Free Rider의 공식 기능은 전부 무료이며, 소스 코드는 공개합니다. 그래서 Free Rider입니다.**

Pro / Premium / Team / Enterprise 같은 유료 기능 등급을 만들지 않고, 결제로 기능을 잠금 해제하는 구조도 두지 않습니다. 후원은 [후원 페이지](https://fairy.hada.io/@free-rider)에서 받습니다. 후원이나 유료 지원은 제품 기능 접근권과 연결하지 않습니다.

코드는 `AGPL-3.0-only`로 공개합니다. 수정본을 배포하거나 네트워크 서비스로 제공할 때도 소스 공개 의무가 이어지는 강한 카피레프트 라이선스입니다. 라이선스 자체는 상업적 이용을 허용하며, “공식 Free Rider는 모든 기능을 무료로 제공한다”는 원칙은 프로젝트 운영 정책입니다.

자세한 원칙은 [All Free Policy](./ALL_FREE.md), 라이선스 전문은 [LICENSE](./LICENSE)를 참고하세요.

## 설치

### Homebrew (권장)

Homebrew를 사용한다면 Cask로 설치할 수 있습니다. 처음 한 번 Free Rider 저장소를 tap으로 연결한 뒤 설치합니다.

```sh
brew tap dohyeon-kr/free-rider https://github.com/dohyeon-kr/free-rider.git
brew install --cask dohyeon-kr/free-rider/free-rider
```

Homebrew 6부터 비공식 tap은 명시적인 신뢰가 필요합니다. 위처럼 **fully-qualified Cask 이름**으로 설치하면 전체 tap이 아니라 Free Rider Cask만 신뢰합니다.

업데이트와 삭제도 일반적인 Homebrew 명령으로 처리할 수 있습니다.

```sh
brew update
brew upgrade --cask dohyeon-kr/free-rider/free-rider
brew uninstall --cask free-rider
```

Homebrew로 설치한 앱도 스스로 업데이트하므로([자동 업데이트](#자동-업데이트)), upgrade 명령은 바로 올리고 싶을 때만 쓰면 됩니다.

새 릴리즈가 배포되면 `Casks/free-rider.rb`의 버전과 Apple Silicon / Intel DMG SHA-256도 릴리즈 워크플로에서 자동 갱신됩니다.

### 직접 다운로드

최신 DMG는 아래 링크에서 바로 받을 수 있습니다.

- [Apple Silicon(`arm64`) DMG](https://github.com/dohyeon-kr/free-rider/releases/latest/download/Free-Rider-mac-arm64.dmg)
- [Intel(`x64`) DMG](https://github.com/dohyeon-kr/free-rider/releases/latest/download/Free-Rider-mac-x64.dmg)

ZIP과 SHA-256 체크섬(`SHA256SUMS-arm64.txt`, `SHA256SUMS-x64.txt`)은 [최신 GitHub Release](https://github.com/dohyeon-kr/free-rider/releases/latest)에 있습니다. 배포 파일은 Developer ID로 서명하고 Apple 공증을 받습니다. Free Rider는 Electron 44 기반이라 macOS 13 Ventura 이상이 필요합니다.

자세한 설치·업데이트 방법은 [시작하기 문서](https://dohyeon-kr.github.io/free-rider/guide/getting-started)를 참고하세요.

## 실행

소스에서 실행하는 방법이며, Node.js 22.12 이상이 필요합니다(CI는 24를 사용합니다).

```sh
npm ci
npm start
```

소스로 켠 앱은 설치한 앱과 같은 데이터 폴더를 쓰고, 쿠키만 따로 저장합니다. 쿠키를 따로 저장하기 전의 브랜치를 그대로 켜면 설치한 앱에 저장된 쿠키가 지워지므로 `npm start -- --user-data-dir=/tmp/free-rider-dev`처럼 다른 폴더로 켜세요.

## 요청과 저장

- 요청 검색 칸 옆 **컬렉션 메뉴**(⋯)의 **새 컬렉션**으로 컬렉션을 만들고, 검색 칸 옆이나 탭 줄의 +로 요청을 추가합니다.
- **새 요청** 창의 **종류**에서 HTTP, SSE, WebSocket 중 하나를 고릅니다. SSE와 WebSocket은 **연결**로 열고 이벤트·메시지를 화면에서 확인하며, Interceptors와 Ride는 HTTP 요청에만 적용됩니다.
- URL 입력란에 cURL 명령을 붙여 넣으면 메서드, 헤더, 본문을 채웁니다.
- 컬렉션·폴더는 화살표로 접고 펼칩니다. 컬렉션 제목 옆 화살표는 컬렉션 선택 메뉴입니다.
- Params / Headers / Body / Auth / Vars / Docs에서 요청을 편집합니다.
- Body는 JSON 같은 문자열, form-urlencoded, 파일을 첨부하는 multipart를 지원합니다.
- Vars 탭의 **응답에서 변수로 꺼내기**로 응답 JSON의 값을 변수에 담아 다음 요청에서 씁니다(예: `token` ← `data.accessToken`).
- 단일 전송은 현재 편집본을 사용합니다. Ride는 저장된 요청을 사용합니다.
- 탭을 닫을 때 변경이 있으면 저장·버리기·취소를 선택합니다.
- 탭 우클릭 메뉴에서 현재 탭 닫기, 다른 탭 닫기, 왼쪽 탭 닫기, 오른쪽 탭 닫기, 저장된 탭 닫기, 모든 탭 닫기를 사용할 수 있습니다.
- 목록의 컬렉션 이름 옆 ⋯에서 **컬렉션 삭제**로 컬렉션 전체를 지울 수 있습니다. 마지막 컬렉션까지 지우면 새로 만들거나 파일을 가져오는 화면이 나옵니다.
- Cmd+S는 열린 요청을, Shift+Cmd+S는 워크스페이스 전체를 저장합니다. 워크스페이스와 API가 보낸 쿠키의 값은 암호화해서 이 Mac에 보관합니다.
- 응답을 받지 못하면 응답 자리에 실패한 이유를 표시합니다. 자세한 기록과 스크립트 로그는 **Console** 탭에 남습니다.
- GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, QUERY와 사용자 메서드를 입력할 수 있습니다. CONNECT 터널과 TRACE/TRACK은 현재 전송 엔진에서 지원하지 않습니다.
- **Compare** 탭에서 지난 응답이나 다른 환경의 응답과 비교해 바뀐 곳만 봅니다. 매번 바뀌는 시각과 id는 뺄 수 있습니다.
- **동시 요청**으로 같은 요청을 최대 100개까지 한꺼번에 보내서 두 번 처리되는지 봅니다. 요청마다 다른 값도 넣을 수 있습니다. 자세한 내용은 [동시 요청 문서](https://dohyeon-kr.github.io/free-rider/guide/concurrent-requests)에 있습니다.
- Cmd+K로 요청, 컬렉션, 폴더, 환경, 코스, 메뉴를 찾아 바로 엽니다. 한글은 초성으로도 찾습니다.
- 단축키는 Cmd+/로 봅니다. 전체 목록은 [단축키 문서](https://dohyeon-kr.github.io/free-rider/guide/requests#shortcuts)에 있습니다.
- 화면 언어는 설정(Cmd+,)에서 시스템 언어 따르기, 한국어, English 중에 고릅니다.

## 환경변수와 Vars

환경변수 화면에서 여러 환경을 만들거나 .env 파일을 연결합니다. 요청에 `{{BASE_URL}}`, `{{accessToken}}`처럼 사용합니다. 이름은 대소문자를 구분합니다. 변수 앞의 체크를 끄면 값은 남고 요청에만 쓰지 않습니다.

변수 우선순위: 컬렉션·폴더 기본값 < 선택 환경 < 요청별 Vars < 실행 중 Vars.

- Environment는 dev/staging/prod처럼 실행 환경에 따라 바뀌는 읽기 전용 값이며 스크립트에서 `ctx.env.get("KEY")`로 읽습니다.
- Vars는 컬렉션·폴더·요청 범위와 실행 중 캡처 값을 포함하며 `ctx.vars.get/set/delete("KEY")`로 다룹니다.
- Auth에서 Bearer, Basic, OAuth 2.0(Authorization Code + PKCE, Client Credentials)을 고릅니다. OAuth 로그인은 기본 브라우저에서 하고, 만료된 토큰은 요청을 보내기 전에 새로 받습니다. [설정 방법](https://dohyeon-kr.github.io/free-rider/guide/requests#oauth)
- Auth 비밀번호와 환경 값처럼 마스킹된 입력은 눈 아이콘으로 표시/숨김을 전환할 수 있습니다.

연결된 파일은 원문을 편집하고 ‘편집 내용 적용’ 또는 ‘파일 저장’을 누릅니다. 다시 읽기는 디스크의 최신 내용을 불러옵니다. 파일이 외부에서 바뀌면 저장을 차단하므로 먼저 다시 읽어 확인하세요. 환경 표는 적용된 값의 확인용입니다.

## 컬렉션 Interceptors

왼쪽 메뉴의 **Scripts**나 컬렉션 개요의 **Interceptors 설정**에서 활성화합니다. 해당 컬렉션에만 적용하며, Ride는 시작할 때의 설정을 끝까지 사용합니다. 코드는 함수 본문으로 작성합니다. 저장한 요청은 변경하지 않습니다.

Before Request 예:

```js
const token = ctx.vars.get("accessToken");
if (token) req.headers.set("Authorization", "Bearer " + token);
req.headers.set("X-Environment", ctx.env.get("ENV"));
```

After Response 예:

```js
if (req.url.includes("/login") && res.status === 200) {
  ctx.vars.set("accessToken", res.json().accessToken);
}
ctx.log("HTTP", res.status);
```

API:
- `req.method`, `req.url`, `req.body`, `req.headers.get/set/delete`
- `res.status`, `res.headers.get`, `res.text()`, `res.json()`
- `ctx.env.get`, `ctx.vars.get/set/delete`, `ctx.log`

환경 값은 읽기 전용입니다. 런타임 값은 같은 컬렉션·환경에서 이어서 사용하며 앱 종료 또는 초기화 시 지워집니다. 파일·셸·직접 네트워크 접근은 제공하지 않습니다. 스크립트는 별도 Worker의 QuickJS에서 시간·메모리 제한으로 실행합니다.

## Ride

코스는 HTTP 요청의 실행 순서를 저장한 것입니다. **새 코스**로 만들고 **요청 넣기**로 저장한 요청을 추가합니다. 같은 요청을 여러 번 넣고 순서를 바꿀 수 있습니다.

**Ride 실행**으로 코스를 실행하고 요청별 결과를 확인합니다. **실패 시 중단**은 기본으로 켜져 있어 첫 실패에서 멈추며, 실행 중에 직접 중지할 수도 있습니다. 상태 코드가 400 미만이고 스크립트 오류가 없으면 PASS입니다. 앞 요청에서 꺼낸 변수는 다음 요청에서 쓸 수 있습니다. 코스에서 step을 빼도 원본 요청은 남습니다. 코스는 저장해야 보관됩니다.

### 터미널과 CI

컬렉션 파일에 저장한 코스를 앱 없이 실행합니다. Node.js 22.12 이상이면 되고, 화면이 없는 Linux에서도 돌아갑니다.

```sh
FREE_RIDER_VAR_password=… npx --yes https://github.com/dohyeon-kr/free-rider/releases/download/vX.Y.Z/free-rider-cli.tgz \
  run open-api.collection.json --ride "주문 흐름" --env CI --env-var baseUrl=https://staging.example.com --reporter-junit results.xml
```

모두 통과하면 종료 코드가 0, 실패하면 1, 잘못 불렀으면 2입니다. 비밀값은 `FREE_RIDER_VAR_<이름>` 환경 변수로 받고 출력과 보고서에서 가립니다. `vX.Y.Z`에 넣을 버전과 GitHub Actions 예시는 [터미널과 CI 문서](https://dohyeon-kr.github.io/free-rider/guide/cli)에 있습니다.

## Mock Server

선택한 경로에는 Mock 응답을 주고, 나머지 요청은 Upstream으로 전달합니다. `127.0.0.1`에서만 연결을 받으며 기본으로 꺼져 있습니다. 응답은 OpenAPI 스키마나 예시에서 만들거나 직접 작성합니다. 쿼리·헤더·본문 조건별로 다른 응답을 주거나, 지연·HTTP 504·연결 끊기를 흉내 낼 수 있습니다. 자세한 내용은 [Mock Server 문서](https://dohyeon-kr.github.io/free-rider/guide/mock-server)를 참고하세요.

## Track · Mock Proxy 연결 · Ride

**Track**에서 전송 히스토리를 확인하고 **Mock Proxy 연결**로 컬렉션, 로컬 포트, Upstream URL을 설정할 수 있습니다. 연결 후 외부 개발 앱의 API Base URL을 표시된 `http://127.0.0.1:<port>` 주소로 변경하면 로컬 프록시를 경유한 실제/Mock 응답이 Track에 기록됩니다. Mock 규칙이 없는 경로는 Upstream으로 전달됩니다.

Track 항목의 **코스에 추가**는 해당 컬렉션의 *기존에 저장된 HTTP 요청*을 찾아 선택한 코스에 삽입합니다. 이 기능은 기록을 복제하지 않고 저장된 요청을 참조하므로, 일치하는 저장 요청이 없으면 먼저 엔드포인트를 만들어야 합니다.

Mock Proxy를 거친 기록은 인증·쿠키 헤더와 토큰·비밀번호 필드를 가립니다. 앱에서 직접 보낸 요청의 기록은 가리지 않습니다. 기록은 모두 합쳐 최근 200개까지 이 Mac에 암호화해 보관합니다. JSON 응답은 **이 응답을 Mock 규칙으로**를 눌러 규칙으로 저장할 수 있습니다.

Ride의 **Mock Proxy를 통해 Ride 실행**을 켜면 같은 컬렉션에서 실행 중인 프록시로 요청을 전달합니다. `{{baseUrl}}`로 시작하는 요청과 설정된 Upstream에 일치하는 절대 URL을 지원하며, 원본 요청이나 환경변수는 수정하지 않습니다. Mock 시나리오가 설정된 코스는 옵션을 끄더라도 자동으로 프록시를 경유합니다. 앱을 재시작하면 Mock Proxy를 다시 시작해야 합니다.

## 명세 동기화

1. OpenAPI 3.x JSON/YAML 파일 또는 URL을 연결합니다.
2. 동기화하면 변경 검토 목록이 열립니다. 이 시점에는 요청이 바뀌지 않습니다.
3. 엔드포인트를 펼쳐 이전 명세·현재 요청·새 명세를 비교합니다. 기존 호출이나 응답 처리를 깨뜨릴 수 있는 변경에는 BREAKING 표시가 붙습니다.
4. 충돌 항목은 현재 값 유지 또는 명세 값 반영을 선택합니다. 미해결 충돌은 반영할 수 없습니다.
5. 체크한 엔드포인트만 반영합니다. 삭제 후보는 기본 미선택입니다.
6. 반영 결과는 저장 성공 후 적용됩니다. 직전 반영은 복원할 수 있습니다.

선택하지 않은 변경은 다음 동기화에서도 남습니다. Headers·Query·응답 스키마는 항목별로 비교하고, 문자열 Body와 배열은 한 값으로 비교합니다. 외부 $ref는 명세를 bundle한 후 가져옵니다. 연결한 파일은 **연결한 명세 파일 다시 읽기**로 재검토합니다.

선택 환경에 baseUrl이 비어 있거나 새 컬렉션의 기본값 그대로이면 명세 서버 주소 등록을 제안합니다. URL 명세의 상대 서버 주소는 명세 URL 기준으로 해석합니다. 명세 URL이 Basic Auth로 보호되어 있으면 명세를 받을 때 쓸 인증을 입력할 수 있습니다. 이 인증 정보는 저장하지 않으므로 앱을 다시 켜면 다시 입력해야 합니다.

## Git

로컬 저장소를 선택하고 컬렉션 파일 저장 → diff 확인 → commit 순서로 사용합니다. `open-api.collection.json`만 커밋하므로 다른 staged 파일은 포함하지 않습니다. 최근 컬렉션 커밋을 표시합니다. Push/Pull은 외부 Git 클라이언트를 사용합니다. 저장소가 없으면 **새 저장소 만들기**로 폴더와 로컬 저장소를 만들 수 있습니다. 저장소를 연결한 컬렉션에 명세 변경을 반영하면 커밋할지 물어봅니다.

공유 파일에는 환경변수 이름만 넣고 값은 넣지 않습니다. 파일 경로와 복원 백업도 제외합니다. Auth, Headers, Params, Vars, Form에 직접 입력한 비밀값은 `token`, `password` 같은 이름으로 찾아 기본으로 비웁니다. URL, Body, Interceptor 코드, Mock 응답 본문에 적은 값은 그대로 남으므로 변수를 사용하세요. 같은 규칙이 컬렉션 내보내기 파일에도 적용됩니다.

## MCP 서버

Claude Code, Codex, Cursor 같은 AI 도구를 연결하면 컬렉션과 요청을 만들고, 요청을 보내고, Ride와 Mock Server를 실행할 수 있습니다. 실패한 요청의 원인 찾기, 말로 Ride 만들기, 서버 코드로 컬렉션 만들기는 MCP 프롬프트로 들어 있습니다.

```sh
claude mcp add --transport http --scope user free-rider http://127.0.0.1:48173/mcp
```

- MCP는 처음부터 켜져 있습니다. 화면 오른쪽 아래 **MCP**에서 끌 수 있고, 한 번 끄면 다시 켤 때까지 꺼져 있습니다.
- 이 Mac에서만 연결되고 웹페이지의 접속은 막습니다.
- Auth, 환경 값, 쿠키, 토큰은 가려서 보냅니다. [가리지 못하는 경우](https://dohyeon-kr.github.io/free-rider/guide/mcp#secrets)도 확인하세요.
- 컬렉션에서 처음 쓰는 서버로 보낼 때는 서버마다 한 번 앱에서 묻습니다.
- 지우기, 커밋, 스크립트 바꾸기, 요청이 가는 주소 바꾸기, OAuth 로그인 창 열기는 할 때마다 묻습니다.

도구 목록과 다른 AI 도구의 설정은 [MCP 문서](https://dohyeon-kr.github.io/free-rider/guide/mcp)에 있습니다.

## 자동 업데이트

배포용 macOS 앱은 Electron 공식 `update.electronjs.org`와 GitHub Releases를 사용합니다. 앱은 아키텍처(`darwin-arm64`, `darwin-x64`)에 맞는 새 버전을 확인하고 백그라운드에서 내려받습니다. 앱을 켤 때와 6시간마다 새 버전을 확인합니다.

macOS Squirrel 자동 업데이트는 Developer ID 서명이 필수이므로 ad-hoc/개발 빌드에서는 자동 업데이트를 비활성화합니다. 새 버전 다운로드가 끝나면 앱 하단에서 설치 및 재시작할 수 있습니다. 저장하지 않은 변경이 있으면 먼저 저장해야 설치할 수 있습니다.

## 문서 개발·배포

문서는 `docs/site/`의 VitePress 프로젝트로 관리합니다.

```sh
cd docs/site
npm install
npm run dev
```

프로덕션 빌드는 다음과 같습니다.

```sh
cd docs/site
npm run build
npm run preview
```

`.github/workflows/docs.yml`은 Pull Request에서 VitePress 빌드를 검증하고, `main`에서 문서나 앱 화면 코드(`src/`)가 바뀌면 `docs/site/.vitepress/dist`를 GitHub Pages에 배포합니다. 별도의 `gh-pages` 브랜치는 사용하지 않습니다. GitHub Pages 저장소 설정의 Source는 `GitHub Actions`로 설정합니다.

## 검증과 빌드

```sh
npm test
npm run test:electron
npm run dist:mac -- --config.mac.identity=null --config.electronFuses.resetAdHocDarwinSignature=true
node scripts/check-saved-cookies.mjs "dist/mac-arm64/Free Rider.app/Contents/MacOS/Free Rider"
```

세 번째 명령은 명령을 실행한 Mac과 같은 아키텍처의 서명하지 않은 DMG/ZIP을 만듭니다. 배포용은 GitHub Actions가 Apple Silicon(`arm64`)과 Intel(`x64`)용을 각각 빌드합니다.

쿠키 암호화는 패키징한 앱에서만 켜집니다. 마지막 명령은 암호화하지 않은 쿠키가 든 폴더를 새 앱으로 열어, 쿠키가 남는지와 파일에 쿠키 값과 응답이 그대로 보이지 않는지를 확인합니다. Intel Mac에서는 `dist/mac` 폴더를 씁니다. 시험용 폴더와 가짜 키체인을 쓰므로 쓰던 데이터는 건드리지 않습니다.

`npm run build:cli`는 터미널용 명령을 `dist/free-rider-cli.tgz`로 묶습니다. 릴리즈 워크플로가 이 파일을 릴리즈에 올립니다.

Electron smoke는 임시 파일·저장소·HTTP 서버로 테스트하며 사용자 워크스페이스를 사용하지 않습니다. 화면 캡처는 `test-results/`에 생성됩니다.

macOS에서 앱을 직접 켜서 시험할 때는 항상 `--use-mock-keychain --user-data-dir=<빈 시험 폴더>`를 붙입니다. 빠뜨리면 실제 키체인을 찾아 비밀번호 창이 뜨거나 쓰던 작업 공간이 열릴 수 있습니다.

구현 및 검증 기록은 `docs/implementation-plan.md`, `docs/completion-audit.md`에 있습니다. 두 문서는 초기 버전(0.2.0)의 구현 계획과 검증 기록이며, 현재 상태를 설명하는 문서는 아닙니다.
