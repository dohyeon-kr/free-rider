const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { removeResponseCache } = require("../src/modules/response-cache.cjs");
const { createMockServer } = require("../src/modules/mock/server.cjs");
const { createRealtimeManager } = require("../src/modules/realtime/index.cjs");
const { createCookieJar } = require("../src/modules/cli/cookies.cjs");
const { fetchText } = require("../src/network.cjs");
const { readSpecSource } = require("../src/modules/sync/source.cjs");

// Answers may be kept for ten minutes, unless the request asks whether they changed.
async function upstream(t) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers);
    res.setHeader("Cache-Control", "max-age=600");
    res.setHeader("ETag", '"v1"');
    if (req.headers["if-none-match"] || req.headers["if-modified-since"]) { res.statusCode = 304; return res.end(); }
    if (req.url === "/events") { res.setHeader("Content-Type", "text/event-stream"); return res.end("data: hi\n\n"); }
    res.end('{"openapi":"3.0.3"}');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: `http://127.0.0.1:${server.address().port}` };
}
const about = (headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => /^(cache-control|pragma|if-)/.test(name)));

test("saved responses of earlier versions are removed, and a failure is only reported", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "response-cache-")), partition = path.join(folder, "Partitions", "free-rider-api"), reports = [];
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  await removeResponseCache(folder, (...args) => reports.push(args)); // Nothing there yet.
  fs.mkdirSync(path.join(partition, "Cache", "Cache_Data"), { recursive: true });
  fs.writeFileSync(path.join(partition, "Cache", "Cache_Data", "entry"), "answer");
  fs.writeFileSync(path.join(partition, "Cookies"), "cookies");
  await removeResponseCache(folder, (...args) => reports.push(args));
  assert.deepEqual(fs.readdirSync(partition), ["Cookies"]);
  assert.deepEqual(reports, []);
  await removeResponseCache("\0", (...args) => reports.push(args));
  assert.equal(reports.length, 1);
});

test("the Mock upstream gets every request, with only the headers of the client", async (t) => {
  const { seen, url } = await upstream(t);
  const port = await new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
  const mock = createMockServer();
  t.after(() => mock.stop());
  await mock.start({ port, upstream: url, collection: { id: "c", requests: [], mock: { rules: [] } } });
  // Not fetch: that one adds headers of its own.
  const get = (headers) => new Promise((done, failed) => http.get({ host: "127.0.0.1", port, path: "/a", headers }, (res) => { res.resume(); res.on("end", () => done(res.statusCode)); }).on("error", failed));
  for (let i = 0; i < 3; i++) assert.equal(await get({}), 200);
  assert.deepEqual(seen.splice(0).map(about), [{}, {}, {}]);
  for (const headers of [{ "if-none-match": '"v1"' }, { "if-modified-since": "Wed, 21 Oct 2015 07:28:00 GMT" }]) {
    assert.equal(await get(headers), 304);
    assert.deepEqual(about(seen.pop()), headers);
  }
  assert.equal(await get({ "cache-control": "max-age=0" }), 200);
  assert.deepEqual(about(seen.pop()), { "cache-control": "max-age=0" });
});

test("a Ride in the terminal sends each request, with only the typed headers", async (t) => {
  const { seen, url } = await upstream(t), jar = createCookieJar();
  for (let i = 0; i < 3; i++) assert.equal((await jar.send(url, { headers: {} })).status, 200);
  assert.deepEqual(seen.splice(0).map(about), [{}, {}, {}]);
  assert.equal((await jar.send(url, { headers: { "If-None-Match": '"v1"' } })).status, 304);
  assert.deepEqual(about(seen.pop()), { "if-none-match": '"v1"' });
});

test("a specification is downloaded each time", async (t) => {
  const { seen, url } = await upstream(t);
  for (let i = 0; i < 3; i++) assert.equal(await readSpecSource(url, null, fetchText), '{"openapi":"3.0.3"}');
  assert.deepEqual(seen.map(about), [{}, {}, {}]);
});

test("SSE sends the typed headers and adds nothing about caches", async (t) => {
  const { seen, url } = await upstream(t);
  for (const headers of [{}, { "cache-control": "max-age=0", accept: "text/event-stream, */*" }]) {
    await new Promise((done) => {
      const realtime = createRealtimeManager({ emit: ({ type }) => { if (type === "message") { realtime.closeAll(); done(); } } });
      realtime.open({ id: "s", kind: "sse", url: url + "/events", headers });
    });
    const got = seen.pop();
    assert.equal(got["cache-control"], headers["cache-control"]);
    assert.equal(got.accept, headers.accept || "text/event-stream");
  }
});
