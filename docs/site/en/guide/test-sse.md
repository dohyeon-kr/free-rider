# Test an SSE Response on Mac

With SSE (Server-Sent Events), the server keeps a connection open and sends events one by one. The response never finishes, so a tool that waits for the end of a response is little help.

This page starts a small test server and receives its events in Free Rider and with `curl`. It also checks that the stream picks up where it left off after a drop. If you do not have Free Rider yet, [install it first](./getting-started.md). The test server needs Node.js.

## 1. Start a test server

Save this as `sse-server.mjs`. It sends an event every second and drops the connection after five. There is nothing to install.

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

Run it in a terminal.

```sh
node sse-server.mjs
```

If you already have an API to check, use its address instead.

## 2. Connect in Free Rider

1. Open a collection and press <kbd>Cmd</kbd> + <kbd>N</kbd>.
2. Choose **SSE** under **Type**, enter a name and press **Create**.
3. Enter `http://localhost:4000` as the address and press **Connect**.

Events appear under **Event Stream** on the right as they arrive. `progress` is the name the server sent in `event:`, and below it is what it sent in `data:`. JSON is shown on separate lines.

<img src="./images/test-sse-en.webp" width="1200" height="760" alt="An SSE request in Free Rider. Progress events pile up in Event Stream, and after a 2000ms wait the stream continues from event 6." />

If your API needs authentication, fill in the **Headers** or **Auth** tab before you connect. Press **Disconnect** when you are done.

## 3. Check that it resumes after a drop

The test server drops the connection after five events. Leave it running and you will see `reconnecting` with `Reconnect in 2000ms`, then event 6 about two seconds later. The server's terminal shows this.

```text
connected, Last-Event-ID: none
connected, Last-Event-ID: 5
```

The two seconds come from the server's `retry: 2000`. `Last-Event-ID` is the `id` of the last event received, and the server uses it to decide where to continue. If events have no `id`, the server cannot tell how far you got.

To stop at the drop, turn off **Reconnect automatically** in the **Settings** tab.

## Check with curl

With `-N`, `curl` prints data as it arrives instead of buffering it. `-i` also prints the response headers.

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

`curl` does not reconnect. To check resuming, send the header yourself. This server then starts at event 6.

```sh
curl -N -H 'Last-Event-ID: 5' http://localhost:4000
```

## Troubleshooting

### It says the Content-Type is not text/event-stream

The `Content-Type` of an SSE response [must be `text/event-stream`](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). Use `curl -i` to see whether the server is sending JSON or an HTML error page instead.

### It connects, but shows 0 events

An event [ends at a blank line](https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation). With a single line break, as in `data: text\n`, the event is not finished yet and does not appear. End it with `\n\n`.

### Events arrive all at once

An nginx in front of the server may be holding the response back. [nginx buffers responses by default](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering). Send an `X-Accel-Buffering: no` response header, or set `proxy_buffering off;` for that location.

### It disconnects after a quiet period

nginx closes the connection when the server sends [nothing for 60 seconds](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout). The SSE standard suggests [sending a comment line every 15 seconds or so](https://html.spec.whatwg.org/multipage/server-sent-events.html#authoring-notes). A line that starts with a colon is a comment and does not count as an event.

```js
setInterval(() => res.write(': ping\n\n'), 15000)
```

### It stalls when several browser tabs are open

Without HTTP/2, a browser opens [at most six connections per domain](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). If every tab uses one SSE connection, the seventh tab waits. HTTP/2 raises this limit considerably.

## Related pages

- [Requests and Saving: SSE and WebSocket](./requests.md#sse-and-websocket)
- [Test a WebSocket Connection on Mac](./test-websocket.md)
- [Environment, Vars, Interceptors](./variables-and-scripts.md)
