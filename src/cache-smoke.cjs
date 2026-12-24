const assert = require("node:assert/strict");
const http = require("node:http");
const main = require("./main.cjs");

// Runs only from smoke.cjs: every send reaches the server, even when the last
// answer may be kept, and nothing about caches is added to a request.
async function run({ js, poll }) {
  let seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: Object.fromEntries(Object.entries(req.headers).filter(([name]) => /^(cache-control|pragma|if-)/.test(name))) });
    res.setHeader("Cache-Control", "max-age=600");
    res.setHeader("ETag", '"v1"');
    if (req.headers["if-none-match"] || req.headers["if-modified-since"]) { res.statusCode = 304; res.end(); }
    else if (req.url === "/moved") res.writeHead(301, { Location: "/target" }).end();
    else if (req.url === "/events") { res.setHeader("Content-Type", "text/event-stream"); res.end("data: hi\n\n"); }
    else res.end('{"ok":true}');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`;
  const request = (path, headers = {}) => ({ id: "cache", name: "Cache", type: "http", method: "GET", url: url + path, query: [], vars: [], body: "", bodyType: "json", authConfig: { type: "none" }, extract: {},
    headers: Object.entries(headers).map(([key, value]) => ({ key, value, enabled: true })) });
  const send = (...args) => js(`window.client.send(${JSON.stringify(request(...args))}, null, null).then((r) => r.status)`);
  const agent = (...args) => main.sendForAgent(request(...args), null, null, {}, { beforeSend: async () => {} }).then((r) => r.status);
  const took = () => { const list = seen; seen = []; return list; };
  try {
    for (const [who, one] of Object.entries({ person: send, agent })) {
      for (let i = 0; i < 3; i++) assert.equal(await one("/kept"), 200);
      assert.deepEqual(took(), Array(3).fill({ url: "/kept", headers: {} }), `${who}: three sends, three requests`);
      for (const headers of [{ "if-none-match": '"v1"' }, { "if-modified-since": "Wed, 21 Oct 2015 07:28:00 GMT" }]) {
        assert.equal(await one("/kept", headers), 304, `${who}: 304 is shown as 304`);
        assert.deepEqual(took(), [{ url: "/kept", headers }]);
      }
      assert.equal(await one("/kept", { "Cache-Control": "max-age=0" }), 200);
      assert.deepEqual(took(), [{ url: "/kept", headers: { "cache-control": "max-age=0" } }]);
    }
    // The app does not follow redirects, and a permanent one is asked again too.
    for (let i = 0; i < 2; i++) await assert.rejects(send("/moved"));
    assert.deepEqual(took(), Array(2).fill({ url: "/moved", headers: {} }));
    for (let i = 1; i <= 3; i++) {
      const { id } = await js(`window.client["realtime-open"](${JSON.stringify({ kind: "sse", url: url + "/events", autoReconnect: false })})`);
      await poll(() => seen.length === i);
      await js(`window.client["realtime-close"](${JSON.stringify(id)})`);
    }
    assert.deepEqual(took(), Array(3).fill({ url: "/events", headers: {} }));
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
module.exports = { run };
