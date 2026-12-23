// Servers on this computer to try concurrent requests on.
const { execFileSync, fork } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const http2 = require("node:http2");
const os = require("node:os");
const path = require("node:path");
const tls = require("node:tls");
const { createWire } = require("../src/modules/concurrent/wire.cjs");
const { createConcurrent } = require("../src/modules/concurrent/index.cjs");
const { createSender } = require("../src/modules/runner/send.cjs");
const { EnvironmentStore } = require("../src/modules/env/index.cjs");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return server.address().port;
}

// One coupon per name. `safe` takes it before it waits; without that everybody who
// asks at the same moment gets one. What it saw is in `seen`.
async function shop(t, { safe = false, waitMs = 40, answer } = {}) {
  const seen = [], taken = new Set();
  let open = 0, most = 0, connections = 0;
  const server = http.createServer(async (req, res) => {
    const at = performance.now();
    most = Math.max(most, ++open);
    res.on("close", () => { open--; });
    const chunks = [];
    try { for await (const chunk of req) chunks.push(chunk); } catch { return; } // Stopped halfway.
    const body = String(Buffer.concat(chunks)), number = seen.push({ at, method: req.method, url: req.url, headers: req.headers, body });
    if (answer) return answer(req, res, body, number);
    const name = req.url;
    const free = !taken.has(name);
    if (safe) taken.add(name);
    await pause(waitMs);
    taken.add(name);
    res.writeHead(free ? 201 : 409, { "Content-Type": "application/json" });
    res.end(JSON.stringify(free ? { ok: true, couponId: number, issuedAt: new Date(1.7e12 + number * 1000).toISOString() } : { error: "already_claimed", timestamp: new Date(1.7e12 + number * 1000).toISOString() }));
  });
  server.on("connection", () => { connections++; });
  const port = await listen(t, server);
  return { url: `http://127.0.0.1:${port}`, seen, most: () => most, connections: () => connections };
}

// A certificate for 127.0.0.1 that only this test trusts.
function certificate(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "free-rider-cert-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => path.join(folder, name));
  fs.writeFileSync(path.join(folder, "c.cnf"), "[req]\ndistinguished_name=d\nx509_extensions=e\nprompt=no\n[d]\nCN=localhost\n[e]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-config", path.join(folder, "c.cnf")], { stdio: "ignore" });
  return { key: fs.readFileSync(key, "utf8"), cert: fs.readFileSync(cert, "utf8") };
}
// answer(stream, headers, number) instead of the usual one. greet(session, number) runs for each connection.
async function shop2(t, { settings, waitMs = 20, answer, greet, mostConnections = Infinity } = {}) {
  const files = certificate(t), seen = [];
  const server = http2.createSecureServer({ ...files, settings });
  let connections = 0, asked = 0, open = 0, most = 0, early = null;
  server.on("connection", (socket) => { if (++asked > mostConnections) socket.destroy(); });
  server.on("session", (session) => { connections++; session.on("error", () => {}); greet?.(session, connections); });
  server.on("stream", (stream, headers) => {
    const at = performance.now();
    let body = "";
    most = Math.max(most, ++open);
    stream.on("close", () => { open--; });
    stream.on("error", () => {});
    if (early) return early(stream);
    stream.on("data", (chunk) => { body += chunk; });
    stream.on("end", async () => {
      seen.push({ at, headers, body, ended: performance.now() });
      if (answer) return answer(stream, headers, seen.length);
      await pause(waitMs);
      if (!stream.destroyed) { stream.respond({ ":status": 200, "content-type": "application/json" }); stream.end('{"ok":true}'); }
    });
  });
  const port = await listen(t, server);
  return { url: `https://127.0.0.1:${port}`, seen, cert: files.cert, most: () => most, asked: () => asked, early: (answer) => { early = answer; }, connections: () => connections };
}

// HTTP/2 written by hand, for what Node's own server would never send. answer(id, number)
// returns what to write for one request: frames, or a function that writes them itself.
const frame = (type, flags, id, body = "") => {
  const data = Buffer.from(body), head = Buffer.alloc(9);
  head.writeUIntBE(data.length, 0, 3);
  head[3] = type;
  head[4] = flags;
  head.writeUInt32BE(id, 5);
  return Buffer.concat([head, data]);
};
const word = (number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(number); return bytes; };
const frames = {
  // `encoding` and `length` are literals with a name from the static table.
  headers(id, { status = 200, encoding = "", length, end = false } = {}) {
    const literal = (name, value) => Buffer.concat([Buffer.from([0x0f, name - 15, value.length]), Buffer.from(value)]);
    return frame(1, end ? 5 : 4, id, Buffer.concat([status === 200 ? Buffer.from([0x88]) : Buffer.concat([Buffer.from([8, 3]), Buffer.from(String(status))]),
      ...(encoding ? [literal(26, encoding)] : []), ...(length === undefined ? [] : [literal(28, String(length))])]));
  },
  data: (id, body, end = false) => frame(0, end ? 1 : 0, id, body),
  reset: (id, code) => frame(3, 0, id, word(code)),
  limit: (count) => frame(4, 0, 0, Buffer.concat([Buffer.from([0, 3]), word(count)])),
  goaway: (last = 2 ** 31 - 1) => frame(7, 0, 0, Buffer.concat([word(last), word(0)])),
};
// limit: how many requests it says it takes at once in a connection. greet(socket) runs after that.
async function byHand(t, answer, { limit, greet } = {}) {
  const files = certificate(t), sockets = new Set(), seen = [];
  const server = tls.createServer({ ...files, ALPNProtocols: ["h2"] }, (socket) => {
    let left = Buffer.alloc(0), greeted = false;
    sockets.add(socket);
    socket.on("error", () => {});
    socket.cork(); // What greet() writes at once arrives in one piece with it.
    socket.write(limit === undefined ? frame(4, 0, 0) : frames.limit(limit));
    greet?.(socket);
    socket.uncork();
    socket.on("data", (chunk) => {
      left = Buffer.concat([left, chunk]);
      if (!greeted) {
        if (left.length < 24) return;
        left = left.subarray(24);
        greeted = true;
      }
      while (left.length >= 9) {
        const length = left.readUIntBE(0, 3), type = left[3], flags = left[4], id = left.readUInt32BE(5);
        if (left.length < 9 + length) return;
        const body = left.subarray(9, 9 + length);
        left = left.subarray(9 + length);
        if (type === 4 && !(flags & 1)) socket.write(frame(4, 1, 0));
        if (type === 6 && !(flags & 1)) socket.write(frame(6, 1, 0, body));
        if (type > 1 || !(flags & 1)) continue;
        const reply = answer(id, seen.push(id));
        if (typeof reply === "function") reply(socket); else socket.write(reply);
      }
    });
  });
  t.after(() => { for (const socket of sockets) socket.destroy(); });
  return { url: `https://127.0.0.1:${await listen(t, server)}`, cert: files.cert, seen, sockets };
}

// byHand in a process of its own, which answers after `ms`. A server in this one could not read
// what arrives while a test stops the run, and it is gone when the connection ends.
async function apart(t, { limit, ms }) {
  const child = fork(__filename, ["apart", String(limit), String(ms)]);
  t.after(() => child.kill());
  const said = () => new Promise((resolve, reject) => { child.once("message", resolve); child.once("exit", () => reject(Error("the server ended"))); });
  const { url, cert } = await said();
  return { url, cert, seen: async () => { const answer = said(); child.send("seen"); return answer; } };
}
if (process.argv[2] === "apart" && process.send) void (async () => {
  const [limit, ms] = process.argv.slice(3).map(Number), after = [];
  const server = await byHand({ after: (run) => after.push(run) }, (id) => (socket) => setTimeout(() => socket.destroyed || socket.write(frames.headers(id, { end: true })), ms), { limit });
  for (const run of after.splice(0, 1)) run(); // The certificate's folder.
  process.on("message", () => process.send(server.seen.length));
  process.send({ url: server.url, cert: server.cert });
})();

const items = (url, count, body = "", more = {}) => Array.from({ length: count }, (_, index) => ({ index, url: `${url}/claim?n=${index}`, method: body ? "POST" : "GET", headers: { "X-Row": String(index), Connection: "close" }, body: Buffer.from(body), ...more }));
async function overWire(t, server, work, options = {}) {
  const sent = new Map(), done = new Map(), failed = new Map();
  const wire = createWire({ ca: () => [server.cert], on: { sent: (index, at) => sent.set(index, at), done: (index, answer) => done.set(index, answer), failed: (index, error, wasSent) => failed.set(index, { error, wasSent }) }, ...options });
  t.after(() => wire.close());
  const spans = await work(wire);
  return { wire, sent, done, failed, spans };
}
const steadily = (list, count) => (wire) => wire.steady(async () => list.shift() || null, count);

// The app's own sender and runner, without Electron.
function open(t, more = {}) {
  const runtime = new EnvironmentStore(), events = [], tracked = [];
  const cookies = more.cookies || (async () => []);
  const sender = createSender({ runtime, cookies, fetcher: fetch, publish: (entry) => tracked.push(entry) });
  const concurrent = createConcurrent({ sender, cookies, defaults: () => ({ "User-Agent": "test", Accept: "*/*" }), emit: (event) => events.push(event), ...more });
  t.after(() => concurrent.close());
  const run = async (config, extra) => {
    const plan = await concurrent.plan(config);
    const { id } = await concurrent.start(plan.id, extra);
    return { plan, id, ...await concurrent.wait(id) };
  };
  return { runtime, sender, concurrent, events, tracked, run };
}
const request = (more = {}) => ({ id: "claim", name: "Claim", type: "http", method: "POST", url: "{{baseUrl}}/claim", query: [], headers: [], vars: [],
  body: '{"code":"WELCOME"}', bodyType: "json", authConfig: { type: "inherit" }, extract: {}, ...more });
const config = (baseUrl, { request: changed, interceptors, environment = {}, collection = {}, ...more } = {}) => ({
  request: request(changed), environment: { id: "local", name: "Local", values: { baseUrl, ...environment } },
  collection: { id: "shop", title: "Shop", requests: [], environments: [], authConfig: { type: "none" }, ...collection },
  interceptors: interceptors ? { enabled: true, before: "", after: "", ...interceptors } : { enabled: false },
  options: { mode: "race", concurrency: 10 }, rows: [], ...more,
});

module.exports = { apart, byHand, config, frames, items, open, overWire, pause, request, shop, shop2, steadily };
