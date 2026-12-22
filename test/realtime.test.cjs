const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SseParser,
  normalizeRealtimeUrl,
  normalizeHeaders,
  normalizeProtocols,
  RealtimeManager,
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
