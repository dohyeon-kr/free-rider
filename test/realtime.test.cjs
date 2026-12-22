const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SseParser,
  normalizeRealtimeUrl,
  normalizeHeaders,
  normalizeProtocols,
  RealtimeManager,
  withCookieJar,
} = require("../src/modules/realtime/index.cjs");

test("normalizes SSE and WebSocket URLs", () => {
  assert.equal(normalizeRealtimeUrl("sse", "https://example.com/events"), "https://example.com/events");
  assert.equal(normalizeRealtimeUrl("websocket", "https://example.com/socket"), "wss://example.com/socket");
  assert.throws(() => normalizeRealtimeUrl("sse", "file:///tmp/a"), /HTTP\/HTTPS/);
  assert.throws(() => normalizeRealtimeUrl("websocket", "ftp://example.com"), /WS\/WSS/);
});

test("validates realtime headers and protocols", () => {
  assert.deepEqual(normalizeHeaders({ Authorization: "Bearer x" }), { Authorization: "Bearer x" });
  assert.throws(() => normalizeHeaders({ "Bad Header": "x" }), /헤더 이름/);
  assert.throws(() => normalizeHeaders({ X: "a\nb" }), /줄바꿈/);
  assert.deepEqual(normalizeProtocols("graphql-ws, chat"), ["graphql-ws", "chat"]);
  assert.throws(() => normalizeProtocols("chat,chat"), /중복/);
});

test("parses SSE across chunk boundaries with multiline data", () => {
  const parser = new SseParser();
  assert.deepEqual(parser.feed("id: 7\r"), []);
  assert.deepEqual(parser.feed("\nevent: update\ndata: hello\n"), []);
  const events = parser.feed("data: world\nretry: 1200\n\n");
  assert.deepEqual(events, [{ event: "update", data: "hello\nworld", id: "7", retry: 1200 }]);
});

test("SSE comments and id-only frames do not dispatch messages", () => {
  const parser = new SseParser();
  assert.deepEqual(parser.feed(": heartbeat\nid: 8\n\n"), []);
  assert.deepEqual(parser.feed("data: ok\n\n"), [{ event: "message", data: "ok", id: "8", retry: 3000 }]);
});

test("WebSocket manager sends messages and emits lifecycle events", async () => {
  const emitted = [];
  class FakeSocket extends EventTarget {
    constructor(url, protocols) {
      super();
      this.url = url;
      this.protocols = protocols;
      this.readyState = 0;
      this.protocol = "chat";
      queueMicrotask(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
      });
    }
    send(value) { this.lastSent = value; }
    close() { this.readyState = 3; }
  }
  const manager = new RealtimeManager({ emit: (event) => emitted.push(event), WebSocketImpl: FakeSocket, sleep: async () => {} });
  const session = manager.open({ kind: "websocket", url: "ws://example.com", protocols: ["chat"], autoReconnect: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(emitted.some((event) => event.type === "open"), true);
  assert.equal(manager.send(session.id, "hello"), true);
  assert.equal(emitted.some((event) => event.type === "sent" && event.data === "hello"), true);
  assert.equal(manager.close(session.id), true);
  assert.equal(emitted.some((event) => event.type === "closed"), true);
});

test("WebSocket custom headers fail explicitly instead of being ignored", () => {
  const manager = new RealtimeManager({ emit() {}, WebSocketImpl: class {} });
  assert.throws(() => manager.open({ kind: "websocket", url: "ws://example.com", headers: { Authorization: "Bearer x" } }), /사용자 정의 헤더/);
});
function sse(chunks, init = {}) {
  return new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close(); },
  }), { headers: { "content-type": "text/event-stream" }, ...init });
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test("SSE messages keep the connection id so the screen can show them", async () => {
  const events = [];
  const manager = new RealtimeManager({ emit: (event) => events.push(event), fetcher: async () => sse(["id: 7\ndata: one\n\ndata: two\n\n"]) });
  const { id } = manager.open({ kind: "sse", url: "http://x.test/events", autoReconnect: false });
  await settle();
  const messages = events.filter((event) => event.type === "message");
  assert.deepEqual(messages.map((event) => [event.id, event.data, event.lastEventId]), [[id, "one", "7"], [id, "two", "7"]]);
});

test("SSE stops on an HTTP error instead of flooding the server", async () => {
  const events = [];
  let calls = 0;
  const manager = new RealtimeManager({ emit: (event) => events.push(event), sleep: async () => {}, fetcher: async () => { calls++; return new Response("no", { status: 404 }); } });
  manager.open({ kind: "sse", url: "http://x.test/missing" });
  await settle();
  assert.equal(calls, 1);
  assert.match(events.find((event) => event.type === "error").message, /404/);
  assert.equal(events.at(-1).type, "closed");
});

test("SSE waits before retrying even when it never connected", async () => {
  const waits = [], events = [];
  let calls = 0, manager;
  const sleep = async (ms) => { waits.push(ms); if (waits.length === 2) manager.closeAll(); };
  manager = new RealtimeManager({ emit: (event) => events.push(event), sleep, fetcher: async () => { calls++; throw Error("net::ERR_CONNECTION_REFUSED"); } });
  manager.open({ kind: "sse", url: "http://x.test/events" });
  await settle();
  assert.deepEqual(waits, [3000, 3000]);
  assert.equal(calls, 2);
  assert.equal(events.filter((event) => event.type === "reconnecting").length, 2);
});

async function reconnects(statuses, { body = "data: one\n\n" } = {}) {
  const waits = [], events = [];
  const answers = [...statuses];
  let manager;
  manager = new RealtimeManager({
    emit: (event) => events.push(event),
    sleep: async (ms) => { waits.push(ms); },
    fetcher: async () => {
      if (!answers.length) { manager.closeAll(); throw Error("done"); }
      const status = answers.shift();
      return status === 200 ? sse([body]) : new Response("no", { status });
    },
  });
  manager.open({ kind: "sse", url: "http://x.test/events" });
  await settle();
  return { waits, left: answers.length, opens: events.filter((event) => event.type === "open").length };
}

test("a stream that once worked retries 5xx and 429 at growing intervals", async () => {
  assert.deepEqual(await reconnects([200, 503, 502, 429, 200, 503]), { waits: [3000, 6000, 12000, 24000, 3000, 6000], left: 0, opens: 2 });
  const { waits } = await reconnects([200, ...Array(8).fill(503)]);
  assert.equal(Math.max(...waits), 60000);
});

test("a stream that never opened, or is gone, does not retry an HTTP error", async () => {
  assert.deepEqual(await reconnects([503, 200]), { waits: [], left: 1, opens: 0 });
  assert.deepEqual(await reconnects([200, 404, 200]), { waits: [3000], left: 1, opens: 1 });
});

test("a typed Cookie header wins over stored cookies with the same name", async () => {
  const jar = async () => [{ name: "sid", value: "jar" }, { name: "theme", value: "dark" }];
  assert.equal(await withCookieJar({ Accept: "x" }, jar), null);
  assert.deepEqual(await withCookieJar({ cookie: "sid=mine; a=b=c" }, jar), { cookie: "sid=mine; a=b=c; theme=dark" });
});
