# MCP 서버

Free Rider를 켜 두면 Claude Code, Codex, Cursor 같은 AI 도구가 앱의 컬렉션을 읽고, 요청을 만들어 보내고, Ride와 Mock Server를 실행할 수 있습니다. 앱 안에서 AI를 실행하지는 않습니다. 쓰던 도구를 그대로 연결합니다.

MCP는 이 컴퓨터에서만 열리고 웹페이지의 접속은 막습니다. Auth, 환경 값, 쿠키 같은 비밀값은 가려서 보냅니다. 지우거나, 커밋하거나, 여러 개를 동시에 보내거나, 처음 쓰는 서버로 보내는 일은 앱에서 먼저 물어봅니다.

## 켜기와 끄기 {#on-off}

MCP는 **처음부터 켜져 있습니다**. 처음 켜졌을 때 화면 오른쪽 아래에 한 번 알려 줍니다.

- 끄기와 켜기: 화면 오른쪽 아래 **MCP 켜짐**을 누르고 **MCP 켜기**를 바꿉니다. **설정**의 **MCP 열기**나 [빠른 찾기](./requests.md#quick-find)로도 갈 수 있습니다.
- 한 번 끄면 다시 켤 때까지 꺼져 있습니다. 앱을 다시 켜거나 업데이트해도 그대로입니다.
- 주소: `http://127.0.0.1:48173/mcp`

**MCP 안 켜짐**이라고 나오면 눌러서 까닭을 확인하세요. 대부분 다른 프로그램이 48173번 포트를 쓰고 있거나, Free Rider가 하나 더 열려 있는 경우입니다. 그 프로그램을 끄고 **다시 켜기**를 누릅니다. MCP가 켜지지 않아도 앱의 다른 기능은 그대로 쓸 수 있습니다.

## AI 도구에 연결하기 {#connect}

앱의 MCP 화면에서 쓰는 도구를 고르고 **복사**를 누릅니다. 직접 하려면 아래 내용을 넣습니다.

**Claude Code**: 터미널에서 한 번 실행합니다.

```sh
claude mcp add --transport http --scope user free-rider http://127.0.0.1:48173/mcp
```

**Codex**: 터미널에서 한 번 실행합니다.

```sh
codex mcp add free-rider --url http://127.0.0.1:48173/mcp
```

**Cursor**: `~/.cursor/mcp.json`에 넣습니다.

```json
{ "mcpServers": { "free-rider": { "url": "http://127.0.0.1:48173/mcp" } } }
```

**VS Code**: `.vscode/mcp.json`에 넣습니다.

```json
{ "servers": { "free-rider": { "type": "http", "url": "http://127.0.0.1:48173/mcp" } } }
```

다른 도구는 Streamable HTTP 서버로 위 주소를 추가합니다. 연결을 AI에게 맡기려면 아래 프롬프트를 전달하세요.

<McpHandoffPrompt locale="ko" />

::: tip AI 도구가 도는 곳을 확인하세요
Free Rider MCP는 `127.0.0.1`에만 열립니다. AI 도구가 VM, 컨테이너, 원격 서버에서 돌면 그곳의 `127.0.0.1`은 이 컴퓨터가 아니므로 연결되지 않습니다.
:::

## 바로 시킬 수 있는 일 {#prompts}

자주 맡기는 세 가지는 MCP 프롬프트로 들어 있습니다. Claude Code에서는 `/`를 누르고 이름을 고릅니다. 그냥 말로 부탁해도 됩니다.

- **`diagnose_request` · 실패한 요청의 원인 찾기**: 요청, 응답, 스크립트 로그, OpenAPI 명세를 보고 까닭을 찾습니다. 고친 요청을 저장하지 않고 보내 본 뒤, 원하면 저장합니다. 요청 이름을 비우면 가장 최근에 실패한 요청을 봅니다.
- **`build_ride` · 말로 Ride 만들기**: "가입하고 로그인해서 주문까지"처럼 말하면 순서를 정하고, 응답 값을 다음 요청의 변수로 잇고, 실행해서 확인합니다.
- **`collection_from_code` · 서버 코드로 컬렉션 만들기**: 서버 코드가 있는 폴더에서 실행하면 경로, 본문, 인증, 응답을 읽어 컬렉션을 만듭니다.

## 앱에서 먼저 묻는 일 {#approval}

읽기, 새로 만들기, 쓰던 서버로 보내기는 묻지 않습니다. AI 도구가 만든 것을 AI 도구가 다시 고칠 때도 묻지 않습니다. 다음은 앱에 창이 뜨고, 허용해야 진행합니다.

- **할 때마다 묻는 일**: 지우기, Git 커밋, [요청을 여러 개 동시에 보내기](#concurrent), 스크립트 바꾸기, 이미 있는 요청이 가는 주소 바꾸기, OAuth 로그인 창 열기. 변수 값을 바꾸거나 다른 환경을 골라서 주소가 바뀔 때도 묻고, 바뀌기 전과 뒤의 주소를 보여 줍니다.
- **서버마다 한 번 묻는 일**: 이 컬렉션에서 직접 보낸 적도, 허용한 적도 없는 서버로 보내기. 비밀값이 없어도 묻습니다. 요청, Ride, SSE, WebSocket, Mock Server의 Upstream, 명세 주소, OAuth 토큰 주소가 모두 같습니다.
- **직접 만든 것을 바꾸는 일**: 요청, 코스의 순서, 환경의 이름과 값, 컬렉션과 폴더 설정, Mock 규칙, OpenAPI 연결. 요청을 옮기거나 폴더 설정을 채워서 요청이 물려받는 헤더나 인증이 달라질 때도 묻습니다. 창에서 **앱을 끌 때까지 묻지 않기**를 고르면 그 종류는 앱을 끌 때까지 묻지 않습니다. 이때도 요청이 가는 주소가 바뀌면 묻습니다.

AI 도구가 만든 것이라도 직접 고쳐서 저장하면 그때부터는 직접 만든 것과 똑같이 묻습니다. 앱을 껐다 켠 뒤에도 그렇습니다.

요청의 이름과 설명, 비어 있던 칸 채우기, 코스 이름과 옵션, Mock 시나리오 이름은 묻지 않고 바꿉니다. 모두 **되돌리기**로 되돌릴 수 있습니다.

창에는 변수를 모두 채운 실제 주소가 나옵니다. 앱의 Mock Server를 거치는 요청이면 Mock Server 뒤의 실제 서버 주소를 보여 줍니다.

50초 안에 답하지 않으면 거절로 처리합니다. AI 도구에는 앱에서 허용이 필요하다고 알려 주므로 멈춰 있지 않습니다.

MCP 화면의 **최근에 한 일**에서 AI 도구가 무엇을 했는지 볼 수 있고, 바꾼 것은 **되돌리기**로 되돌립니다. 이 목록은 앱을 끄면 지워집니다.

저장하지 않은 편집이 앱에 있으면 AI 도구가 저장할 수 없습니다. 먼저 **모두 저장**을 누르세요. AI 도구가 바꾼 내용은 열려 있는 화면에 바로 나타납니다. AI 도구가 저장하는 순간에 입력하고 있었다면 입력한 내용이 남고, AI 도구가 바꾼 다른 항목만 합쳐집니다.

### 직접 보내는 요청 {#own-requests}

- AI 도구가 보낸 요청에서 `extract`로 꺼낸 값은 이미 값이 있는 변수를 덮지 않습니다. 값이 없던 변수에만 쓰입니다.
- AI 도구가 바꾼 컬렉션에서 처음 가는 서버로 직접 보내면, 보내기 전에 앱이 그 주소를 한 번 확인합니다. **다른 환경으로 보내서 비교**할 때도 같습니다. 거절하면 보내지 않고 비교 기록에도 남지 않습니다.

## 비밀값 {#secrets}

- Auth, 쿠키, 토큰, API 키, 비밀번호 칸은 `[REDACTED]`로 보냅니다. OAuth 토큰은 상태와 만료 시각만 알려 줍니다.
- 환경 값과 응답에서 꺼내 저장한 값은 본문이나 로그, 오류에 나와도 <code v-pre>{{이름}}</code>으로 바꿔 보냅니다. 주소나 폼, Basic Auth에 넣느라 인코딩된 값도 찾습니다. 환경 값을 읽는 도구는 없고, 이름만 볼 수 있습니다.
- Track 기록에는 그때 쓴 비밀값이 함께 저장되어, 앱을 다시 켜거나 값을 바꾼 뒤에도 가려집니다. 어떤 값이 비밀인지 적혀 있지 않은 이전 버전의 기록은 본문과 헤더 값 등을 빼고 보냅니다. 요청을 다시 보내면 볼 수 있습니다.
- Git diff는 비밀값일 수 있는 부분을 넓게 가립니다. 비밀값이 아닌 값이 가려질 수도 있습니다.
- `[REDACTED]`가 든 채로 저장해도 원래 값은 그대로 남습니다.
- 원래 값은 앱의 Track과 환경변수 화면에서 볼 수 있습니다.
- 비밀값이 모두 합쳐 1MB 가까이 되면 다 찾을 수 없으므로, 가리지 않고 보내는 대신 아무것도 보내지 않습니다. 아주 긴 환경 값을 지우고 앱을 다시 켜세요.

다음은 막지 못합니다.

- 스크립트나 서버가 비밀값의 모양을 바꾸면(뒤집기, 해시 등) 같은 값인지 알 수 없습니다. 그래서 AI 도구가 스크립트를 바꿀 때는 코드를 보여 주고 매번 묻습니다.
- 6자보다 짧거나 숫자뿐인 값은 변수 이름이나 응답의 칸 이름에 `token`, `password` 같은 말이 있을 때만 가립니다.
- AI 도구가 비밀값 전체를 짐작해서 맞히면, 맞았다는 것은 알 수 있습니다. 일부만 맞힌 것은 알 수 없습니다. 다만 짐작한 값을 저장한 뒤 앱을 껐다 켜면 한 글자쯤은 확인할 수 있습니다.
- 서버 주소는 가리지 않습니다.
- 한 번 허용한 서버에는 AI 도구가 어떤 값이든 보낼 수 있습니다. 믿는 서버만 허용하세요.
- MCP에는 비밀번호가 없습니다. 이 컴퓨터에서 도는 다른 프로그램이나 같은 컴퓨터를 쓰는 다른 사용자도 연결할 수 있습니다. 여럿이 쓰는 컴퓨터에서는 쓰지 않을 때 꺼 두세요.

## 도구 {#tools}

기존 이름과 입력은 그대로이므로 예전에 연결한 도구도 계속 쓸 수 있습니다.

### 컬렉션, 폴더, 환경

| 도구 | 하는 일 |
| --- | --- |
| `list_collections` | 컬렉션 목록과 환경 이름, OpenAPI 연결 여부 보기 |
| `get_collection` | 컬렉션의 설명, 폴더, 공통 Headers·Vars·Auth 보기 |
| `set_collection` | 컬렉션 만들기·바꾸기 |
| `set_folder` | 폴더 만들기, 설정 바꾸기, 이름 바꾸기, 옮기기 |
| `list_environments` | 환경과 변수 이름, 값이 있는지 보기. 값은 보내지 않음 |
| `set_environment` | 환경 만들기, 고르기, 값 넣기, 변수 켜고 끄기 |
| `export_collection` | 앱의 내보내기와 같은 파일 받기. 비밀값은 뺌 |
| `delete_item` | 요청, 폴더, 환경, 변수, 컬렉션 지우기. 매번 물음 |

### 요청과 응답

| 도구 | 하는 일 |
| --- | --- |
| `list_requests` | 요청 목록 보기와 찾기 |
| `get_request` | 요청 보기. 쓰는 변수와 빠진 변수, 명세의 파라미터와 응답도 함께 |
| `set_request` | 요청 만들기(`requestId` 생략)·바꾸기·폴더 옮기기 |
| `import_curl` | cURL 명령으로 요청 만들기 |
| `send_request` | 요청 보내기. `overrides`로 저장하지 않고 고쳐서 보내기. SSE와 WebSocket은 정한 시간만큼 듣기 |
| `send_concurrent` | 요청 하나를 [여러 개 동시에 보내기](#concurrent). 매번 물음 |
| `get_concurrent_result` / `stop_concurrent` | 동시 요청의 결과나 그중 하나의 응답 전체 보기 / 멈추기 |
| `get_last_response` | 다시 보내지 않고 마지막 응답, 스크립트 로그, 명세와 맞는지 보기 |
| `check_responses` | 기록된 응답이 OpenAPI 명세와 맞는지 비교. 20초 안에 끝내지 못하면 검사하지 못한 요청을 알려 줌 |
| `list_network_history` | Track의 최근 요청 보기. `failed`로 실패만 |
| `get_network_entry` | Track 기록 하나를 자세히 보기 |
| `get_collection_interceptors` / `set_collection_interceptors` | 컬렉션 스크립트 보기 / 바꾸기. 바꿀 때 매번 물음 |

### Ride

| 도구 | 하는 일 |
| --- | --- |
| `list_courses` / `get_course` | 코스 목록 / 순서와 꺼내는 값 보기 |
| `set_course` | 요청 순서로 코스 만들기·바꾸기 |
| `delete_course` | 코스 지우기. 매번 물음 |
| `ride_course` | 코스 실행. 단계마다 상태, 저장한 변수 이름, 로그, 명세 비교, 본문 앞부분을 돌려줌 |

### OpenAPI

| 도구 | 하는 일 |
| --- | --- |
| `get_openapi_spec` | 연결된 명세와 요청 목록 보기 |
| `set_openapi_source` / `unlink_openapi` | 명세 URL 연결 / 연결 끊기. 저장한 요청은 그대로 |
| `review_openapi` | 연결된 명세나 `document`로 넘긴 명세와 저장된 요청 비교. 바꾸지 않음 |
| `apply_openapi_review` | 고른 변경만 반영. `["*"]`는 전부 |

### Mock Server

| 도구 | 하는 일 |
| --- | --- |
| `get_mock_server` / `list_mock_rules` | 상태와 시나리오 / 규칙 목록 보기 |
| `start_mock_server` / `stop_mock_server` | 저장된 설정으로 켜기 / 끄기 |
| `select_mock_scenario` | 켜진 서버의 시나리오 고르기 |
| `set_mock_scenario` / `delete_mock_scenario` | 시나리오 만들기·이름 바꾸기 / 지우기 |
| `set_mock_rule` / `delete_mock_rule` | 규칙 만들기·바꾸기 / 지우기 |
| `create_mock_from_history` | 실제 응답으로 Mock 규칙 만들기 |

### Git

| 도구 | 하는 일 |
| --- | --- |
| `get_git_status` | 브랜치, 바뀐 파일, 최근 커밋, diff 보기 |
| `commit_collection` | 컬렉션 파일만 커밋. 매번 물음. push는 하지 않음 |

파일을 골라야 하는 일(로컬 명세 파일, `.env` 연결, 첨부 파일)과 쿠키 지우기는 앱에서 합니다.

`free-rider://guide` 자원에는 변수, 값 꺼내기, 스크립트, Mock 규칙 쓰는 법이 들어 있습니다. AI 도구가 필요할 때 읽습니다.

## 요청 만들기와 고치기 {#requests}

`set_request`에는 바꿀 항목만 넘깁니다. 빼 둔 항목은 그대로 남습니다. `requestId`를 빼면 새 요청을 만듭니다.

```json
{
  "collectionId": "collection-1",
  "name": "로그인",
  "group": "회원",
  "method": "POST",
  "url": "{{baseUrl}}/login",
  "body": "{\"email\":\"{{EMAIL}}\",\"password\":\"{{PASSWORD}}\"}",
  "extract": { "accessToken": "$.data.accessToken" }
}
```

- Params, Headers, Vars, `form`, `extract`는 넘기면 그 항목 전체를 바꿉니다. `authConfig`, `sse`, `websocket`은 넘긴 값만 합칩니다.
- `form`의 값은 인코딩하지 말고 그대로 넣습니다. 보낼 때 앱이 인코딩합니다.
- `extract`로 꺼낸 값은 다음 요청에서 <code v-pre>{{accessToken}}</code>처럼 씁니다. 2xx 응답에서만 꺼냅니다.
- 없는 `requestId`를 넘기면 새로 만들지 않고 `Request not found` 오류를 돌려줍니다.

저장하지 않고 시험하려면 `send_request`의 `overrides`를 씁니다.

```json
{
  "collectionId": "collection-1",
  "requestId": "request-1",
  "overrides": { "body": "{\"quantity\":2}" }
}
```

## 동시에 보내기 {#concurrent}

`send_concurrent`로 [동시 요청](./concurrent-requests.md)을 보냅니다. "쿠폰이 동시에 두 번 써지는지 확인해 줘"처럼 부탁할 수 있습니다.

```json
{
  "collectionId": "collection-1",
  "requestId": "use-coupon",
  "concurrency": 10,
  "expect": { "target": "2xx", "op": "exactly", "count": 1 },
  "data": [{ "token": "user-1-token" }, { "token": "user-2-token" }]
}
```

- 보낼 때마다 앱에서 메서드, 주소, 개수를 보여 주고 묻습니다. 이 물음은 끌 수 없습니다. 처음 쓰는 서버라면 같은 창에 함께 나옵니다.
- `mode`는 한꺼번에 보내는 `race`(기본값)나 이어서 보내는 `steady`입니다. `steady`에서는 `total`로 모두 몇 개인지 정합니다.
- 상태 코드별 개수, 응답 묶음, 걸린 시간, 통과 여부를 돌려줍니다. 오래 걸리면 먼저 답하고, 나머지는 `get_concurrent_result`로 읽습니다. `number`를 넘기면 그 요청과 응답 전체를 봅니다.
- OAuth 2.0 토큰이 필요하면 먼저 한 번만 받아 모두 함께 씁니다. 토큰을 받을 주소도 같은 창에 나옵니다.
- 비밀값은 다른 도구와 똑같이 가립니다. 앱에서 직접 보낸 동시 요청의 결과는 AI 도구가 읽을 수 없습니다.
- MCP를 끄면 AI 도구가 보내던 동시 요청도 멈춥니다.

## Ride 만들기 {#build-ride}

`set_course`에 요청 ID를 순서대로 넘기고, 돌려받은 `courseId`로 `ride_course`를 부릅니다. 같은 요청을 여러 번 넣어도 됩니다.

```json
{
  "collectionId": "collection-1",
  "name": "가입하고 주문",
  "requestIds": ["signup", "login", "order"],
  "stopOnFailure": true
}
```

`mockScenarioId`를 넘기면 실행하는 동안만 그 Mock 시나리오를 쓰고, `useMockProxy`를 켜면 실행 중인 Mock Server를 거칩니다. 자세한 내용은 [Ride](/guide/collection-runner)와 [Mock Server](/guide/mock-server)를 참고하세요.

## OpenAPI로 채우기 {#from-openapi}

`review_openapi`는 비교만 하고, `apply_openapi_review`가 고른 것을 반영합니다.

```json
{
  "reviewId": "review-id",
  "selectedIds": ["GET /users", "POST /users"],
  "resolutions": [
    { "requestId": "GET /users", "field": "description", "choice": "incoming" }
  ]
}
```

- 명세 주소가 없으면 `document`에 JSON이나 YAML 글을 넘깁니다. 서버 코드로 컬렉션을 만들 때 쓰는 방법입니다.
- `conflict: true`인 항목은 앱에서 고친 값과 새 명세가 다른 곳입니다. `local`(저장된 값)이나 `incoming`(명세 값)을 골라야 합니다.
- `reviewId`는 10분 동안 쓸 수 있고, 그사이 컬렉션이 바뀌면 다시 비교해야 합니다.
- 반영한 내용은 앱의 OpenAPI 화면에서 되돌릴 수 있습니다.
- 앱에 입력한 명세 인증 값은 MCP에서 쓰지 않습니다. 인증이 필요한 명세는 앱에서 검토하거나 [Swagger 환경 변수](./openapi-sync.md#viewup-swagger)를 설정하세요.

## 연결을 확인하는 방법 {#protocol}

2026-07-28 MCP와 `initialize`로 시작하는 이전 MCP를 함께 지원합니다. JSON으로 답하는 Streamable HTTP 방식이고 세션을 두지 않습니다.

`Host`가 `127.0.0.1`이나 `localhost`가 아니거나, 다른 `Origin`이 붙은 요청은 403으로 거절합니다. 브라우저에서 도는 MCP 도구는 그래서 연결되지 않습니다.
