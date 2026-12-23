const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const { refusal } = require("../src/modules/mcp/access.cjs");
const { DEFAULT_HOST, createLocalMcpHttpServer } = require("../src/modules/mcp/server.cjs");

const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });

// Raw request, because fetch() does not let us lie about Host and Origin.
function call(port, { method = "POST", path = "/mcp", headers = {}, body = INIT } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method, path, setHost: false,
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json", ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on("error", reject);
    request.end(method === "POST" ? body : undefined);
  });
}
async function running(t) {
  const seen = [];
  const server = createLocalMcpHttpServer({
    handle: async (message, context) => {
      seen.push({ message, context });
      return { jsonrpc: "2.0", id: 1, result: {} };
    },
  }, { port: 0 });
  const { port } = await server.start();
  t.after(() => server.stop());
  return { port, seen, server };
}

test("programs on this computer are answered, with their name for the activity list", async (t) => {
  const { port, seen } = await running(t);
  assert.equal((await call(port, { headers: { "User-Agent": "claude-code/2.1 (cli)" } })).status, 200);
  assert.equal((await call(port, { headers: { Host: `localhost:${port}` } })).status, 200);
  assert.equal(seen[0].context.client, "claude-code");
});

test("the server only listens on the loopback address", async (t) => {
  assert.equal(DEFAULT_HOST, "127.0.0.1");
  const { port } = await running(t);
  const others = Object.values(os.networkInterfaces()).flat()
    .filter((item) => item.family === "IPv4" && !item.internal).map((item) => item.address);
  for (const host of others) {
    const answered = await new Promise((resolve) => {
      const socket = net.connect({ host, port, timeout: 1000 });
      socket.on("connect", () => { socket.destroy(); resolve(true); });
      for (const event of ["error", "timeout"]) socket.on(event, () => { socket.destroy(); resolve(false); });
    });
    assert.equal(answered, false, "answered on " + host);
  }
});

test("a page of another site, a rebound name and a local dev page are refused before the body is read", async (t) => {
  const { port, seen } = await running(t);
  for (const headers of [
    { Origin: "https://evil.example" },
    { Origin: "null" },
    { Origin: "http://localhost:3000" }, // Another local page is still a page.
    { Origin: `https://127.0.0.1:${port}` },
    { Host: `evil.example:${port}` },
    { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` },
    { Host: `127.0.0.1.evil.example:${port}` },
    { Host: `127.0.0.1@evil.example` },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
  ]) {
    const reply = await call(port, { headers });
    assert.equal(reply.status, 403, JSON.stringify(headers));
    assert.equal(reply.headers["access-control-allow-origin"], undefined);
    assert.match(reply.text, /Forbidden (host|origin)/);
  }
  assert.equal(seen.length, 0);
});

test("requests a page can send without asking first do not reach the tools", async (t) => {
  const { port, seen } = await running(t);
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain; x=application/json", "application/jsonp"])
    assert.equal((await call(port, { headers: { "Content-Type": type } })).status, 415, type);
  assert.equal((await call(port, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } })).status, 403);
  assert.equal((await call(port, { method: "GET" })).status, 405);
  assert.equal(seen.length, 0);
});

test("a WebSocket is not opened", async (t) => {
  const { port, seen } = await running(t);
  const first = await new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(
      `GET /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: https://evil.example\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`));
    socket.on("data", (data) => { socket.destroy(); resolve(String(data).split("\r\n")[0]); });
    socket.on("error", reject);
  });
  assert.equal(first, "HTTP/1.1 403 Forbidden");
  assert.equal(seen.length, 0);
});

test("a missing Host is refused and an IPv6 loopback Host is accepted", () => {
  assert.equal(refusal({}), "Forbidden host");
  assert.equal(refusal({ host: "[::1]:48173" }), "");
  assert.equal(refusal({ host: "127.0.0.1:48173", origin: "http://127.0.0.1:48173", "sec-fetch-site": "same-origin" }), "");
});
