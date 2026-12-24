# 맥에서 WebSocket 연결 테스트하기

WebSocket은 연결 하나로 서버와 메시지를 주고받는 방식이에요. 연결되는지, 보낸 메시지에 맞는 답이 오는지, 끊길 때 이유가 무엇인지를 차례로 확인하면 돼요.

여기서는 테스트 서버를 하나 띄우고 Free Rider로 메시지를 주고받아요. 터미널에서 하는 방법도 있어요. Free Rider가 없다면 [먼저 설치하세요](./getting-started.md). 테스트 서버에는 Node.js가 필요해요.

## 1. 테스트 서버 띄우기

빈 폴더에서 `ws` 패키지를 설치하세요.

```sh
npm install ws
```

같은 폴더에 아래 코드를 `ws-server.mjs`로 저장하세요. 받은 메시지를 그대로 돌려주는 서버예요. 주소에 `token=demo`가 없으면 연결을 끊고, `bye`를 받아도 끊어요.

```js
import { WebSocketServer } from 'ws'

const server = new WebSocketServer({ port: 4001 })

server.on('connection', (socket, request) => {
  const { searchParams } = new URL(request.url, 'http://localhost')
  if (searchParams.get('token') !== 'demo') return socket.close(1008, 'token required')

  socket.send(JSON.stringify({ type: 'welcome' }))
  socket.on('message', data => {
    const text = data.toString()
    if (text === 'bye') return socket.close(1000, 'see you')
    socket.send(JSON.stringify({ type: 'echo', received: text }))
  })
})

console.log('ws://localhost:4001')
```

터미널에서 실행해요.

```sh
node ws-server.mjs
```

## 2. 연결하고 메시지 보내기

1. 컬렉션을 열고 <kbd>Cmd</kbd> + <kbd>N</kbd>을 눌러요.
2. **종류**에서 **WebSocket**을 고르고 이름을 적은 뒤 **만들기**를 눌러요.
3. 주소에 `ws://localhost:4001?token=demo`를 넣고 **연결**을 눌러요.
4. 아래 입력 칸에 메시지를 적고 **보내기**를 눌러요.

```json
{ "type": "subscribe", "room": "news" }
```

**Message Timeline**에 보낸 메시지는 `sent`, 받은 메시지는 `message`로 나와요. 시간과 크기도 함께 보여서 어떤 메시지에 답이 왔는지 순서대로 볼 수 있어요.

<img src="./images/test-websocket-ko.webp" width="1200" height="760" alt="Free Rider의 WebSocket 요청 화면. welcome 메시지를 받고, subscribe 메시지를 보낸 뒤 echo 답을 받았어요." />

## 3. 끊긴 이유 보기

자동 재연결이 켜져 있으면 끊긴 이유가 나오지 않고 다시 연결해요. 이유를 보려면 **Settings** 탭에서 **자동 재연결**을 끄세요.

그다음 주소를 `ws://localhost:4001`로 바꿔 토큰 없이 연결해 보세요. 연결되자마자 `closed`가 나오고, 그 아래에 서버가 보낸 이유인 `token required`가 보여요.

<img src="./images/test-websocket-closed-ko.webp" width="1200" height="760" alt="자동 재연결을 끈 Free Rider 화면. 연결되자마자 closed가 나오고 이유는 token required예요." />

Free Rider는 서버가 함께 보낸 문구를 보여 줘요. 종료 코드는 보여 주지 않아요. 코드까지 필요하면 아래의 `wscat`을 쓰세요.

## 터미널에서 확인하기

### wscat으로 주고받기

`wscat`은 터미널에서 메시지를 주고받는 도구예요. 연결한 뒤 메시지를 적고 <kbd>Enter</kbd>를 누르면 보내요.

```sh
npx wscat -c "ws://localhost:4001?token=demo"
```

```text
Connected (press CTRL+C to quit)
< {"type":"welcome"}
> hello
< {"type":"echo","received":"hello"}
> bye
Disconnected (code: 1000, reason: "see you")
```

토큰을 빼고 연결하면 `Disconnected (code: 1008, reason: "token required")`가 나와요.

### curl로 받기만 하기

서버가 보내는 메시지만 볼 때는 `curl`로도 돼요. curl 8.18에서 확인했어요.

```sh
curl -N "ws://localhost:4001?token=demo"
```

`curl --version`의 `Protocols`에 `ws`가 없으면 이 주소를 열 수 없어요. curl 문서는 명령줄에서 메시지를 주고받는 기능을 [아직 만들지 않았다고](https://curl.se/docs/websocket.html) 설명해요. 보내는 것까지 확인하려면 `wscat`이나 Free Rider를 쓰세요.

## 잘 안될 때

### WebSocket 연결 오류가 나와요

그 주소에서 WebSocket을 받지 않으면 나와요. 경로와 포트가 맞는지, TLS를 쓰는 서버라면 `ws://` 대신 `wss://`를 썼는지 확인하세요.

서버 앞에 nginx가 있다면 `Upgrade` 헤더가 전달되는지도 보세요. nginx는 [이 헤더를 저절로 넘기지 않아요](https://nginx.org/en/docs/http/websocket.html).

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
```

### 인증 헤더를 넣을 곳이 없어요

Free Rider의 WebSocket 연결에는 헤더를 직접 넣을 수 없어요. 토큰은 주소의 쿼리로 보내거나 **Protocols** 탭의 subprotocol로 보내세요. 서버가 `Authorization` 헤더만 받는다면 `wscat -H "Authorization: Bearer …"`로 확인하세요.

### 1분쯤 조용하면 끊겨요

nginx는 서버에서 [60초 동안 아무 데이터도 오지 않으면](https://nginx.org/en/docs/http/websocket.html) 연결을 끊어요. 서버가 그보다 자주 ping을 보내게 하거나 `proxy_read_timeout`을 늘리세요.

ping을 받은 쪽은 [pong으로 답해야 해요](https://datatracker.ietf.org/doc/html/rfc6455#section-5.5.2). Free Rider는 알아서 답하고, ping은 화면에 표시하지 않아요.

### 종료 코드가 무슨 뜻인지 모르겠어요

자주 보는 코드예요. 전체 목록은 [MDN 문서](https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent/code)에 있어요.

| 코드 | 뜻 |
| --- | --- |
| 1000 | 할 일을 마치고 정상으로 끊었어요. |
| 1001 | 서버가 내려가거나 브라우저가 페이지를 떠났어요. |
| 1006 | 종료 신호 없이 끊겼어요. 서버가 보내는 코드가 아니라 받는 쪽이 붙이는 값이에요. |
| 1008 | 서버의 규칙에 맞지 않아 끊었어요. 인증에 실패했을 때도 자주 써요. |
| 1009 | 메시지가 너무 커요. |
| 1011 | 서버에 예상하지 못한 문제가 생겼어요. |

## 함께 보면 좋은 문서

- [요청과 저장: SSE와 WebSocket](./requests.md#sse-websocket)
- [맥에서 SSE 응답 테스트하기](./test-sse.md)
- [환경변수와 스크립트](./variables-and-scripts.md)
