# 요청과 저장

## 컬렉션, 폴더, 요청

`컬렉션 메뉴`(⋯)의 `새 컬렉션`으로 컬렉션을 만들고 `+`로 요청을 추가합니다. 컬렉션과 폴더는 접고 펼칠 수 있으며 컬렉션 제목 옆 선택 메뉴에서 현재 컬렉션을 바꿉니다.

요청 편집기는 다음 탭을 제공합니다.

| 탭 | 용도 |
| --- | --- |
| Params | URL query parameter |
| Headers | 요청 헤더 |
| Body | 문자열, form-urlencoded 또는 multipart 본문 |
| Auth | Bearer / Basic / OAuth 2.0 인증 |
| Vars | 요청 범위 변수 |
| Docs | 요청 설명 |

## URL과 HTTP 메서드

HTTP 요청의 URL은 `http://` 또는 `https://` 절대 주소여야 합니다. <code v-pre>{{BASE_URL}}</code> 같은 변수를 먼저 치환한 뒤 URL을 검증합니다.

URL 입력란에 `curl` 명령을 붙여 넣으면 메서드, 헤더, 본문까지 요청에 채웁니다.

지원 범위는 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, `QUERY`와 유효한 사용자 정의 HTTP 메서드입니다.

- `CONNECT`는 지원하지 않습니다.
- `TRACE`, `TRACK`은 지원하지 않습니다.
- URL에 `user:password@host` 형식의 인증정보를 넣을 수 없습니다. Auth 또는 `Authorization` 헤더를 사용하세요.
- `GET`과 `HEAD`에서는 Body를 전송하지 않습니다.

요청은 보낼 때마다 서버로 갑니다. 응답에 `Cache-Control: max-age`가 있어도 전에 받은 응답을 다시 쓰지 않습니다. `If-None-Match`를 직접 넣으면 그대로 보내고, 서버가 답한 304를 그대로 보여 줍니다.

## Params와 Headers

활성화된 항목만 전송합니다. Params 값이 빈 문자열이면 해당 query parameter를 추가하지 않습니다.

키와 값에 변수를 사용할 수 있는 위치는 기능마다 다릅니다. 현재 요청 실행 시 URL, query 값, header 값, body와 Auth 값의 <code v-pre>{{NAME}}</code>를 해석합니다.

## Body와 파일 첨부

일반 Body는 변수 치환 후 문자열로 전송합니다. multipart Body에서는 text part와 file part를 함께 보낼 수 있습니다.

- multipart text 값에도 변수를 사용할 수 있습니다.
- multipart 파일은 하나에 **25MB**, 요청당 모두 합쳐 **50MB**까지입니다.
- multipart 전송 시 `Content-Type`은 런타임이 boundary를 붙일 수 있도록 Free Rider가 직접 제거하고 `FormData`에 맡깁니다.
- 파일 슬롯을 더 이상 해석할 수 없는 경우 파일을 다시 선택해야 합니다.

### Form URL Encoded

Body 형식에서 **Form URL Encoded**를 고르면 key-value 표로 입력합니다. 값은 원래 값 그대로 적으면 되고, 보낼 때 변수를 치환한 뒤 `application/x-www-form-urlencoded` 규칙으로 인코딩합니다. 그래서 `+`, `/`, `=`가 든 Base64 값이나 `&`, 공백, 한글도 서버에서 원래 값으로 읽힙니다.

- `Content-Type` 헤더를 직접 넣지 않았다면 `application/x-www-form-urlencoded`를 자동으로 붙입니다. 직접 넣었다면(예: `charset` 지정) 그 값을 그대로 씁니다.
- 체크를 끈 행은 보내지 않습니다. GET/HEAD 요청에는 본문과 자동 헤더를 붙이지 않습니다.
- form 행은 요청의 `form` 필드에 저장되며, 기존 `body` 문자열은 건드리지 않습니다.

## Auth

컬렉션, 폴더, 요청 범위에서 Auth를 상속할 수 있습니다. 요청에서 명시한 Auth가 상위 범위보다 우선합니다. Auth를 설정했다면 Headers에 직접 적은 `Authorization`보다 Auth가 우선합니다.

### Bearer

```text
Bearer {{accessToken}}
```

### Basic

사용자명과 비밀번호를 합쳐 Base64 Basic Authorization 헤더를 생성합니다. Auth 값에도 변수를 사용할 수 있습니다.

### OAuth 2.0 {#oauth}

앱이 토큰을 받아 `Bearer` 헤더로 보내고, 만료되면 새로 받습니다. 컬렉션이나 폴더에 설정하면 그 아래 요청이 토큰 하나를 같이 씁니다. 토큰은 환경마다 따로 둡니다.

| Grant Type | 쓰는 때 | 토큰을 받는 방법 |
| --- | --- | --- |
| Authorization Code (PKCE) | 사용자가 로그인하는 API | **토큰 받기**를 누르면 기본 브라우저에서 로그인 |
| Client Credentials | 서버끼리 쓰는 API | 요청을 보낼 때 자동으로 |

Implicit과 Password 방식은 [더 이상 권장하지 않는 방식](https://www.rfc-editor.org/rfc/rfc9700.html)이라 지원하지 않습니다.

1. **인증 방식**에서 **OAuth 2.0**을 고르고 Auth URL, Access Token URL, Client ID를 채웁니다. Client Secret은 있을 때만 적습니다.
2. 로그인 서버에 Callback URL을 등록합니다. 비워 두면 `http://127.0.0.1/callback`이고, 로그인할 때마다 빈 포트를 씁니다. 서버가 포트까지 같아야 한다고 하면 `http://127.0.0.1:8765/callback`처럼 포트를 정해 양쪽에 똑같이 적습니다. 끝의 `/`까지 적은 그대로 보냅니다.
3. **토큰 받기**를 누르고 브라우저에서 로그인합니다. 5분 안에 끝내지 않거나 **취소**를 누르면 그만둡니다.

- **만료**: 끝나기 1분 전부터는 요청을 보내기 전에 토큰을 새로 받습니다. Ride에서도 같습니다. 새로 받지 못하면 요청을 보내지 않고 까닭을 보여 줍니다.
- **다시 로그인이 필요할 때**: 요청이나 Ride를 실행해도 브라우저를 저절로 열지 않습니다. Auth 탭에서 직접 로그인합니다.
- **서버가 토큰을 먼저 끝냈을 때**: 응답이 401이고 로그에 까닭이 나옵니다. Auth 탭에서 토큰을 새로 받습니다.
- **지우기**: 이 컴퓨터에 있는 토큰만 지웁니다. 서버에서 로그아웃하지는 않습니다. 컬렉션, 폴더, 요청, 환경을 지우고 저장하면 그 토큰도 지웁니다.
- **추가 항목**: 서버가 다른 값을 더 받으면 Auth URL 뒤에 `?prompt=consent`처럼 붙입니다.

토큰은 컬렉션과 다른 파일에 암호화해서 보관합니다. 그래서 Git 저장소, 내보낸 파일, Track 기록, AI 도구에 나가지 않습니다. Client Secret은 비밀번호와 같은 [공유 규칙](./git.md#shared-values)을 따릅니다. 팀과 공유하는 컬렉션이면 <code v-pre>{{CLIENT_SECRET}}</code>처럼 변수로 적으세요.

폴더 이름을 바꾸거나 주소, Client ID, Scope를 고치면 다시 로그인해야 합니다. WebSocket에는 헤더를 넣을 수 없어서 토큰도 보내지 않습니다.

## SSE와 WebSocket {#sse-websocket}

**새 요청** 창의 **종류**에서 HTTP, SSE, WebSocket 중 하나를 고릅니다. **연결** 또는 <kbd>Cmd</kbd> + <kbd>Enter</kbd>로 연결하고, **연결 끊기**로 닫습니다.

| 타입 | URL | 탭 |
| --- | --- | --- |
| SSE | HTTP, HTTPS | Params, Headers, Auth, Vars, Settings, Docs |
| WebSocket | WS, WSS | Params, Protocols, Vars, Settings, Docs |

WebSocket URL에 `http://` 또는 `https://`를 입력하면 `ws://` 또는 `wss://`로 바꿉니다.

- WebSocket은 사용자 정의 handshake 헤더를 보낼 수 없습니다. 인증에는 query parameter나 Protocols 탭의 subprotocol을 사용합니다.
- WebSocket 메시지는 입력한 뒤 **보내기**를 눌러 전송합니다.
- SSE는 직접 입력한 `Cookie` 헤더와 이전 로그인에서 저장한 쿠키를 함께 보냅니다. 이름이 같으면 직접 입력한 값을 씁니다.
- SSE는 `Cache-Control: no-cache`를 자동으로 보내지 않습니다. 필요하면 Headers에 직접 넣습니다.

Settings 탭의 **자동 재연결**은 기본으로 켜져 있습니다. SSE는 첫 연결에서 서버가 HTTP 오류(예: 404)로 답하거나 응답이 `text/event-stream`이 아니면 오류를 표시하고 멈춥니다.

한 번 연결된 뒤 끊기면 `Last-Event-ID`를 보내며 다시 연결하고, 서버가 `retry`로 보낸 간격을 따릅니다. 재연결에서 5xx 또는 429를 받으면 간격을 최대 60초까지 늘려 가며 다시 시도합니다. 그 밖의 4xx를 받으면 멈춥니다.

이벤트 하나 또는 메시지 하나는 최대 1MB이고, 화면에는 최근 이벤트 300개를 남깁니다.

컬렉션 Interceptors는 SSE와 WebSocket 연결에서 실행되지 않습니다. Ride에는 HTTP 요청만 넣을 수 있습니다.

테스트 서버를 띄워 따라 해 보려면 [맥에서 SSE 응답 테스트하기](./test-sse.md)와 [맥에서 WebSocket 연결 테스트하기](./test-websocket.md)를 보세요.

## 저장과 탭

<kbd>Cmd</kbd> + <kbd>S</kbd>는 열려 있는 요청을, <kbd>Shift</kbd> + <kbd>Cmd</kbd> + <kbd>S</kbd>는 워크스페이스 전체를 저장합니다. 워크스페이스는 암호화해서 이 Mac에 보관합니다. 저장하기 바로 전의 파일도 `workspace.enc.bak`으로 하나 남깁니다.

API가 보낸 쿠키의 값도 암호화해서 보관합니다. 만료 시각이 없는 쿠키는 앱을 끄면 사라집니다.

저장하지 않은 변경이 있으면 닫거나 새로고침하기 전에 물어봅니다.

- 창 닫기: **저장하고 닫기**, **계속 편집**, **저장하지 않고 닫기**
- 새로고침(<kbd>Cmd</kbd> + <kbd>R</kbd>): **계속 편집**, **저장하지 않고 새로고침**
- 탭 닫기: **저장하고 닫기**, **버리고 닫기**, 취소

탭 우클릭 메뉴에서는 현재 탭, 다른 탭, 저장된 탭, 모든 탭을 닫을 수 있습니다.

목록의 컬렉션 이름 옆 ⋯에서 **컬렉션 삭제**를 누르면 컬렉션 전체를 지웁니다. 마지막 컬렉션까지 지우면 새 컬렉션을 만들거나 파일을 가져오는 화면이 나옵니다.

### 폴더 삭제

폴더 메뉴에서 **폴더 삭제**를 누르면 폴더만 지웁니다. 안에 있던 요청과 하위 폴더는 지우지 않고 한 단계 위로 옮깁니다. 폴더에 설정한 변수, 헤더, 인증은 함께 사라지므로 옮긴 요청이 그 설정을 쓰고 있었는지 확인하세요. 옮길 위치에 같은 이름의 폴더가 있으면 삭제하지 않고 이름을 먼저 바꾸도록 안내합니다.

### 컬렉션 내보내기

목록의 컬렉션 이름 옆 ⋯의 **컬렉션 내보내기**로 컬렉션을 파일로 저장해 공유할 수 있습니다. 환경변수는 이름만 넣고 값은 뺍니다. 요청의 Auth, Headers, Params, Vars, Form에 직접 입력한 비밀값도 비웁니다. 비우는 항목은 내보내기 전 확인 창에 나옵니다. 앱에 저장된 값은 바뀌지 않습니다. 값까지 넣으려면 **비밀값도 그대로 넣기**를 선택하세요.

URL, Body, Interceptor 코드, Mock 응답 본문에 직접 적은 값은 그대로 들어갑니다. 내보내기 전에 <code v-pre>{{TOKEN}}</code> 같은 변수로 바꾸세요. Git 저장소에 저장할 때도 [같은 규칙](./git.md#shared-values)을 적용합니다.

## 응답과 Console

응답 영역의 Body 탭에는 서버 응답을 표시합니다. 응답을 받지 못하면 같은 자리에 **응답을 받지 못했어요**와 실패한 이유를 표시하고, **Console 보기**로 자세한 기록을 열 수 있습니다. 응답은 받았지만 Interceptor에서 오류가 났다면 응답 위에 오류를 표시합니다. 직접 취소한 요청은 실패가 아니라 **취소됨**으로 표시합니다.

스크립트 로그는 Console 탭에 표시합니다. 응답은 최대 **10MB**까지 읽습니다.

요청 자체의 네트워크 타임아웃은 **30초**이며 HTTP redirect는 자동으로 따라가지 않고 오류로 처리합니다.

### 응답에서 찾기 {#find-in-response}

<kbd>Cmd</kbd> + <kbd>F</kbd>를 누르면 지금 보고 있는 응답 탭에서 글자를 찾습니다. <kbd>Enter</kbd>나 <kbd>Cmd</kbd> + <kbd>G</kbd>로 다음, <kbd>Shift</kbd>를 함께 눌러 이전 위치로 가고, <kbd>Esc</kbd>로 닫습니다.

## 응답 비교 {#compare-responses}

응답 영역의 **Compare** 탭에서 같은 요청의 두 응답을 나란히 놓고 바뀐 곳만 봅니다. 상태 코드, 헤더, 본문을 비교합니다. JSON은 키 순서와 들여쓰기가 달라도 같은 것으로 보고, 값이 바뀐 줄만 표시합니다. 두 응답을 받은 요청이 서로 다르면 각각의 메서드와 주소를 함께 보여 줍니다.

- **지난 응답과 비교**: 요청을 다시 보내고 **Compare**를 열면 바로 전 응답과 비교합니다. 더 오래된 응답은 위쪽 목록이나 **History** 탭의 **지금 응답과 비교**로 고릅니다.
- **다른 환경과 비교**: **다른 환경으로 보내서 비교**를 누르고 환경을 고르면 지금 화면의 요청을 그 환경에도 보냅니다. 마지막 응답을 받은 뒤 요청이나 환경을 고쳤다면 두 환경에 모두 다시 보냅니다. 선택한 환경은 바뀌지 않습니다. GET, HEAD, OPTIONS, QUERY가 아니면 데이터를 바꿀 수 있으므로 보내기 전에 확인합니다.

보낼 때마다 바뀌는 값은 비교에서 뺄 수 있습니다. **시각과 id 빼기**를 켜면 시각, id, 추적용 헤더를 한 번에 뺍니다. 바뀐 줄에 마우스를 올리고 **빼기**를 누르면 그 값만 뺍니다. 뺀 값은 위에 표시되며, 누르면 다시 비교합니다. 이 선택은 요청마다 이 Mac에만 기억하고 컬렉션이나 Git 저장소에는 넣지 않습니다.

앱을 다시 켠 뒤에도 Track에 남아 있는 응답과 비교할 수 있습니다. 이 기록에는 본문이 512KB까지만 남으므로, 그보다 큰 본문은 같은지 다른지만 알려 줍니다. 확인할 수 없으면 비교하지 못했다고 표시합니다.

## 동시 요청 {#concurrent}

같은 요청을 여러 개 동시에 보내서 두 번 처리되는지, 느려지는지 볼 수 있습니다. 요청 위쪽의 **동시 요청**을 누릅니다. 자세한 내용은 [동시 요청](./concurrent-requests.md)을 참고하세요.

## 빠른 찾기 {#quick-find}

<kbd>Cmd</kbd> + <kbd>K</kbd>를 누르고 이름, 주소, 메서드의 일부를 입력하면 요청, 컬렉션, 폴더, 환경, Ride 코스, 메뉴와 동작을 찾습니다. 화살표로 고르고 <kbd>Enter</kbd>로 엽니다. 찾거나 화살표로 고른 요청이나 코스에서 <kbd>Cmd</kbd> + <kbd>Enter</kbd>를 누르면 열면서 바로 보내거나 실행합니다. 어느 환경으로 보내는지는 아래에 나옵니다.

아무것도 입력하지 않으면 최근에 연 것이 먼저 나옵니다. 띄어쓰기는 달라도 되고, 한글은 `ㄹㄱㅇ`처럼 초성만 입력해도 찾습니다.

## 단축키 {#shortcuts}

앱에서는 <kbd>Cmd</kbd> + <kbd>/</kbd>나 왼쪽 아래 **단축키**로 볼 수 있습니다.

| 요청 | 키 |
| --- | --- |
| 보내기 / 보내기 취소 | <kbd>⌘Enter</kbd> / <kbd>⌘.</kbd> |
| 저장 / 모두 저장 | <kbd>⌘S</kbd> / <kbd>⇧⌘S</kbd> |
| 새 요청 / 새 폴더 | <kbd>⌘N</kbd> <kbd>⌘T</kbd> / <kbd>⇧⌘N</kbd> |
| 복제 / 이름 변경 | <kbd>⌘D</kbd> / <kbd>⇧⌘R</kbd> <kbd>F2</kbd> |
| 주소 칸으로 가기 | <kbd>⌘L</kbd> |
| Params ~ Docs 탭 | <kbd>⌥⌘1</kbd> ~ <kbd>⌥⌘6</kbd> |
| 편집 되돌리기 / 다시 적용 | <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd> |

| 응답 | 키 |
| --- | --- |
| 응답에서 찾기, 다음 / 이전 | <kbd>⌘F</kbd>, <kbd>⌘G</kbd> / <kbd>⇧⌘G</kbd> |
| 본문 복사 | <kbd>⇧⌘C</kbd> |
| 응답 비교 | <kbd>⇧⌘D</kbd> |
| Body ~ Schema 탭 | <kbd>⌥⇧⌘1</kbd> ~ <kbd>⌥⇧⌘6</kbd> |

| 찾기와 이동 | 키 |
| --- | --- |
| 빠른 찾기 | <kbd>⌘K</kbd> <kbd>⌘P</kbd> <kbd>⇧⌘P</kbd> |
| 목록에서 요청 찾기 | <kbd>⇧⌘F</kbd> |
| 환경 바꾸기 / 환경변수 설정 | <kbd>⇧⌘E</kbd> / <kbd>⌘E</kbd> |
| 요청 목록 접기·펼치기 | <kbd>⌘&#92;</kbd> |
| 컬렉션 파일 가져오기 | <kbd>⌘O</kbd> |
| 설정 / 단축키 보기 | <kbd>⌘,</kbd> / <kbd>⌘/</kbd> |

| 탭 | 키 |
| --- | --- |
| 닫기 / 닫은 탭 다시 열기 | <kbd>⌘W</kbd> / <kbd>⇧⌘T</kbd> |
| 다음 탭 | <kbd>⌃Tab</kbd> <kbd>⇧⌘]</kbd> <kbd>⌥⌘→</kbd> |
| 이전 탭 | <kbd>⌃⇧Tab</kbd> <kbd>⇧⌘[</kbd> <kbd>⌥⌘←</kbd> |
| 왼쪽 / 오른쪽으로 옮기기 | <kbd>⌘[</kbd> / <kbd>⌘]</kbd> |
| 번호로 가기 (9는 마지막 탭) | <kbd>⌘1</kbd> ~ <kbd>⌘9</kbd> |
