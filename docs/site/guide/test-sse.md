# 맥에서 SSE 응답 테스트하기

SSE(Server-Sent Events)는 서버가 연결을 열어 둔 채 이벤트를 하나씩 보내는 방식이에요. 응답이 끝나지 않기 때문에, 응답이 끝나야 결과를 보여 주는 도구로는 확인하기 어려워요.

여기서는 테스트 서버를 하나 띄우고, Free Rider와 `curl`로 이벤트를 받아 봐요. 연결이 끊겼을 때 이어 받는지도 확인해요. Free Rider가 없다면 [먼저 설치하세요](./getting-started.md). 테스트 서버에는 Node.js가 필요해요.

## 1. 테스트 서버 띄우기

아래 코드를 `sse-server.mjs`로 저장하세요. 1초마다 이벤트를 보내고, 5개를 보내면 연결을 끊는 서버예요. 설치할 패키지는 없어요.

```js
import { createServer } from 'node:http'

createServer((req, res) => {
  const last = Number(req.headers['last-event-id'] || 0)
  console.log('connected, Last-Event-ID:', req.headers['last-event-id'] ?? 'none')
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  res.write('retry: 2000\n\n')
  let id = last
  const timer = setInterval(() => {
    id += 1
    res.write(`id: ${id}\nevent: progress\ndata: {"step": ${id}}\n\n`)
    if (id % 5 === 0) res.end()
  }, 1000)
  res.on('close', () => clearInterval(timer))
}).listen(4000, () => console.log('http://localhost:4000'))
```

터미널에서 실행해요.

```sh
node sse-server.mjs
```

이미 확인할 API가 있다면 그 주소를 쓰면 돼요.

## 2. Free Rider에서 연결하기

1. 컬렉션을 열고 <kbd>Cmd</kbd> + <kbd>N</kbd>을 눌러요.
2. **종류**에서 **SSE**를 고르고 이름을 적은 뒤 **만들기**를 눌러요.
3. 주소에 `http://localhost:4000`을 넣고 **연결**을 눌러요.

오른쪽 **Event Stream**에 이벤트가 도착하는 대로 쌓여요. `progress`는 서버가 `event:`로 보낸 이름이고, 그 아래가 `data:`로 보낸 내용이에요. JSON이면 줄을 나눠 보여 줘요.

<img src="./images/test-sse-ko.webp" width="1200" height="760" alt="Free Rider의 SSE 요청 화면. Event Stream에 progress 이벤트가 쌓이고, 2000ms 뒤에 다시 연결해 6번 이벤트부터 이어 받았어요." />

인증이 필요한 API라면 **Headers**나 **Auth** 탭에 값을 넣고 연결하세요. 다 봤으면 **연결 끊기**를 눌러요.

## 3. 끊겼다가 이어 받는지 보기

테스트 서버는 이벤트를 5개 보내면 연결을 끊어요. 그대로 두면 `reconnecting`과 `2000ms 후 다시 연결`이 보이고, 2초 뒤 6번 이벤트부터 이어져요. 서버를 띄운 터미널에는 이렇게 나와요.

```text
connected, Last-Event-ID: none
connected, Last-Event-ID: 5
```

2초는 서버가 `retry: 2000`으로 정한 간격이에요. `Last-Event-ID`는 마지막으로 받은 이벤트의 `id`예요. 서버는 이 값을 보고 어디부터 다시 보낼지 정해요. 이벤트에 `id`를 넣지 않으면 서버는 어디까지 받았는지 알 수 없어요.

끊긴 순간만 보고 싶다면 **Settings** 탭에서 **자동 재연결**을 끄세요.

## curl로 확인하기

`-N`을 붙이면 `curl`이 출력을 모아 두지 않고 바로 보여 줘요. `-i`는 응답 헤더도 함께 보여 줘요.

```sh
curl -N -i http://localhost:4000
```

```text
HTTP/1.1 200 OK
Content-Type: text/event-stream
Cache-Control: no-cache
…

retry: 2000

id: 1
event: progress
data: {"step": 1}
```

`curl`은 끊겨도 다시 연결하지 않아요. 이어 받기는 헤더를 직접 넣어서 확인해요. 이 서버라면 6번부터 와요.

```sh
curl -N -H 'Last-Event-ID: 5' http://localhost:4000
```

## 잘 안될 때

### Content-Type이 text/event-stream이 아니라고 나와요

SSE 응답의 `Content-Type`은 [`text/event-stream`이어야 해요](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). 서버가 JSON이나 HTML 오류 페이지를 보내고 있지 않은지 `curl -i`로 확인하세요.

### 연결은 됐는데 이벤트가 0개예요

이벤트는 [빈 줄을 만나야 끝나요](https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation). `data: 내용\n`처럼 줄바꿈이 하나뿐이면 아직 끝나지 않은 이벤트라서 화면에 나오지 않아요. `\n\n`으로 끝내세요.

### 이벤트가 한꺼번에 몰려서 와요

서버 앞의 nginx가 응답을 모으고 있을 수 있어요. [nginx는 기본으로 응답을 모아서 전달해요](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering). 응답에 `X-Accel-Buffering: no` 헤더를 넣거나 그 주소에서 `proxy_buffering off;`를 쓰세요.

### 한동안 조용하면 끊겨요

nginx는 서버에서 [60초 동안 아무것도 오지 않으면](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout) 연결을 끊어요. SSE 표준은 [15초쯤마다 주석 줄을 보내는 방법](https://html.spec.whatwg.org/multipage/server-sent-events.html#authoring-notes)을 권해요. 콜론으로 시작하는 줄은 주석이라서 이벤트로 세지 않아요.

```js
setInterval(() => res.write(': ping\n\n'), 15000)
```

### 브라우저에서 탭을 여러 개 열면 멈춰요

HTTP/2가 아니면 브라우저는 [도메인마다 연결을 6개까지만](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) 열어요. 탭마다 SSE를 하나씩 쓰면 일곱 번째 탭부터 기다려요. HTTP/2를 쓰면 이 제한이 훨씬 커져요.

## 함께 보면 좋은 문서

- [요청과 저장: SSE와 WebSocket](./requests.md#sse-websocket)
- [맥에서 WebSocket 연결 테스트하기](./test-websocket.md)
- [환경변수와 스크립트](./variables-and-scripts.md)
