// Servers on this computer to try concurrent requests on.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const http2 = require("node:http2");
const os = require("node:os");
const path = require("node:path");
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
    for await (const chunk of req) chunks.push(chunk);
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
async function shop2(t, { settings, waitMs = 20 } = {}) {
  const files = certificate(t), seen = [];
  const server = http2.createSecureServer({ ...files, settings });
  let connections = 0;
  server.on("session", (session) => { connections++; session.on("error", () => {}); });
  server.on("stream", (stream, headers) => {
    const at = performance.now();
    let body = "";
    stream.on("error", () => {});
    stream.on("data", (chunk) => { body += chunk; });
    stream.on("end", async () => {
      seen.push({ at, headers, body, ended: performance.now() });
      await pause(waitMs);
      if (!stream.destroyed) { stream.respond({ ":status": 200, "content-type": "application/json" }); stream.end('{"ok":true}'); }
    });
  });
  const port = await listen(t, server);
  return { url: `https://127.0.0.1:${port}`, seen, cert: files.cert, connections: () => connections };
}

// The app's own sender and runner, without Electron.
function open(t, more = {}) {
  const runtime = new EnvironmentStore(), events = [], tracked = [];
  const cookies = more.cookies || (async () => []);
  const sender = createSender({ runtime, cookies, fetcher: fetch, publish: (entry) => tracked.push(entry) });
  const concurrent = createConcurrent({ sender, cookies, defaults: () => ({ "User-Agent": "test", Accept: "*/*" }), emit: (event) => events.push(event), ...more });
  t.after(() => concurrent.close());
  const run = async (config, extra) => {
    const plan = await concurrent.plan(config);
    const { id } = await concurrent.start(config, { targets: plan.targets, ...extra });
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

module.exports = { config, open, pause, request, shop, shop2 };
