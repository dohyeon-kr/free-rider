# Test a WebSocket Connection on Mac

A WebSocket carries messages both ways over one connection. To test one, check that it connects, that each message gets the right answer, and why it closes.

This page starts a small test server and exchanges messages with it in Free Rider. There is a terminal way too. If you do not have Free Rider yet, [install it first](./getting-started.md). The test server needs Node.js.

## 1. Start a test server

Install the `ws` package in an empty folder.

```sh
npm install ws
```

In the same folder, save this as `ws-server.mjs`. It sends back every message it receives. It closes the connection if the address has no `token=demo`, or when it receives `bye`.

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

Run it in a terminal.

```sh
node ws-server.mjs
```

## 2. Connect and send a message

1. Open a collection and press <kbd>Cmd</kbd> + <kbd>N</kbd>.
2. Choose **WebSocket** under **Type**, enter a name and press **Create**.
3. Enter `ws://localhost:4001?token=demo` as the address and press **Connect**.
4. Type a message in the box at the bottom and press **Send**.

```json
{ "type": "subscribe", "room": "news" }
```

In **Message Timeline**, messages you sent are marked `sent` and messages you received are marked `message`. Each has a time and a size, so you can follow which answer came after which message.

<img src="./images/test-websocket-en.webp" width="1200" height="760" alt="A WebSocket request in Free Rider. It received a welcome message, sent a subscribe message and received the echo." />

## 3. See why it closed

With automatic reconnection on, Free Rider connects again without showing the reason. To see it, turn off **Reconnect automatically** in the **Settings** tab.

Then change the address to `ws://localhost:4001` and connect without the token. `closed` appears right after the connection opens, with the reason the server sent: `token required`.

<img src="./images/test-websocket-closed-en.webp" width="1200" height="760" alt="Free Rider with automatic reconnection off. The connection closes right after it opens, and the reason is token required." />

Free Rider shows the text the server sent, but not the close code. If you need the code, use `wscat` below.

## Check in the terminal

### Send and receive with wscat

`wscat` exchanges messages in the terminal. Once connected, type a message and press <kbd>Enter</kbd> to send it.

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

Without the token you get `Disconnected (code: 1008, reason: "token required")`.

### Only receive with curl

To watch what the server sends, `curl` is enough. This was checked with curl 8.18.

```sh
curl -N "ws://localhost:4001?token=demo"
```

If `ws` is missing from `Protocols` in `curl --version`, your curl cannot open this address. The curl documentation says work on two-way WebSocket messaging in the command-line tool [has not been started](https://curl.se/docs/websocket.html). To test sending as well, use `wscat` or Free Rider.

## Troubleshooting

### It shows a WebSocket connection error

Nothing at that address accepts WebSocket connections. Check the path and port, and use `wss://` instead of `ws://` if the server uses TLS.

If nginx is in front of the server, check that it passes the `Upgrade` header. nginx [does not pass it on by itself](https://nginx.org/en/docs/http/websocket.html).

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
```

### There is nowhere to enter an auth header

Free Rider cannot add your own headers to a WebSocket connection. Send the token in the query of the address, or as a subprotocol in the **Protocols** tab. If the server only accepts an `Authorization` header, check it with `wscat -H "Authorization: Bearer …"`.

### It disconnects after about a quiet minute

nginx closes the connection when the server sends [no data for 60 seconds](https://nginx.org/en/docs/http/websocket.html). Have the server send a ping more often than that, or raise `proxy_read_timeout`.

Whoever receives a ping [must answer with a pong](https://datatracker.ietf.org/doc/html/rfc6455#section-5.5.2). Free Rider answers by itself and does not show pings.

### What does the close code mean?

These are the common ones. The full list is on [MDN](https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent/code).

| Code | Meaning |
| --- | --- |
| 1000 | The work is done and the connection closed normally. |
| 1001 | The server is going down, or the browser left the page. |
| 1006 | It closed without a close signal. Servers do not send this code. The receiving side assigns it. |
| 1008 | It closed because of a server rule. Failed authentication often uses this code. |
| 1009 | A message was too big. |
| 1011 | Something unexpected went wrong on the server. |

## Related pages

- [Requests and Saving: SSE and WebSocket](./requests.md#sse-and-websocket)
- [Test an SSE Response on Mac](./test-sse.md)
- [Environment, Vars, Interceptors](./variables-and-scripts.md)
