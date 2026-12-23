// Nothing an AI tool or a server sends may keep the app busy.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");
const { createMasker, redactDiff, redactNetworkEntry, redactScript } = require("../src/modules/mcp/redact.cjs");
const { offVariablesUsed } = require("../src/modules/env/active.mjs");
const { interpolate } = require("../src/modules/runner/request.cjs");
const { resolveRideUpstream } = require("../src/ui/ride-proxy.mjs");

const shop = { collectionId: "shop" };
function plain(baseUrl) {
  const state = workspace(baseUrl), [col] = state.collections;
  return Object.assign(state, { collections: [{ ...col, headers: [], folders: [], rides: [], interceptors: { enabled: false, before: "", after: "" }, authConfig: { type: "none" }, requests: [request("ping")] }] });
}

test("hiding is over in a moment for large and for hostile bodies", () => {
  const kb = 512, fill = (piece) => piece.repeat(Math.ceil(kb * 1024 / piece.length)).slice(0, kb * 1024);
  const inner = JSON.stringify(Array.from({ length: kb * 24 }, (_, id) => ({ id, name: "item " + id, ok: true, note: "hello world" })));
  const bodies = {
    "JSON inside a JSON string, cut": JSON.stringify({ payload: inner }).slice(0, kb * 1024),
    "JSON three times nested, cut": JSON.stringify({ p: JSON.stringify({ p: inner }) }).slice(0, kb * 1024),
    "list": inner.slice(0, kb * 1024), quotes: fill('"'), "quote and backslash": fill('"\\'), backslashes: fill("\\"), "open strings": fill('"a":"'), "names": fill('"token":'),
    spaces: '"a"' + fill(" "), "names and spaces": fill('"a"' + " ".repeat(400)), equals: fill("a="), pairs: fill("password=x&"), bearer: fill("Bearer "), jwt: fill("-eyJ0123456789"),
    "jwt dots": fill("eyJ."), "sk": fill("sk-"), base64: fill("QUJD"), percent: fill("%25"), "percent open": fill("%"), "unicode": fill("\\u00"), brackets: fill("[{"), "braces": fill("{{"),
    "names in braces": fill("{{ "), "script quotes": fill("token = '"), "backticks": fill("`${"), comments: fill("/*"), "almost a secret": fill("value-000000000"), html: fill("&amp"), dashes: fill("-----BEGIN "), letters: fill("a"),
  };
  const secrets = Array.from({ length: 150 }, (_, index) => [`value-0000000001-${index}`, `{{S${index}}}`]);
  // Around 0.3 s each; the rest is for a busy computer. What is not linear takes minutes.
  const limit = 4000, slow = [];
  for (const [name, body] of Object.entries(bodies)) {
    const mask = createMasker(secrets.map(([value, label]) => ({ value, label })));
    const jobs = {
      record: () => redactNetworkEntry({ hidden: secrets, request: { url: "http://x.example/?a=" + body.slice(0, 8192), headers: { "X-A": body.slice(0, 8192) }, body }, response: { headers: {}, body }, logs: [body.slice(0, 4000)] }, mask),
      old: () => redactNetworkEntry({ request: { url: "http://x.example/?" + body, body }, response: { headers: {}, body } }, mask),
      script: () => redactScript(body), diff: () => redactDiff("+" + body + "\n+ \"a\": \"" + body + '",'), cut: () => mask.cut(body, body.length - 5),
    };
    for (const [job, run] of Object.entries(jobs)) {
      const from = performance.now();
      run();
      const took = performance.now() - from;
      if (took > limit) slow.push(`${name} ${job} ${Math.round(took)}ms`);
    }
  }
  assert.deepEqual(slow, []);
});

test("a response of many megabytes does not stop the app", async (t) => {
  const server = await openServer(t, (_req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ list: "\\\"{".repeat(1.8 * 1024 * 1024) })); });
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  let longest = 0, last = performance.now();
  const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 10);
  t.after(() => clearInterval(beat));
  const { body, bodyCut } = await app.call("send_request", { ...shop, requestId: "ping", maxBodyChars: 100 });
  assert.equal(body.length, 100);
  assert.match(bodyCut, /Characters 0-100/);
  assert.ok(longest < 2000, `stopped for ${Math.round(longest)}ms`);
});

test("a pattern from a document cannot stop the app either", async (t) => {
  const server = await openServer(t, (_req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "a".repeat(60) + "!" })); });
  const state = plain(server.url);
  state.collections[0].requests[0].responses = { 200: { content: { "application/json": { schema: { type: "object", properties: { id: { type: "string", pattern: "^(a+)+$" } } } } } } };
  const app = await openApp(t, { baseUrl: server.url, state });
  const from = performance.now();
  assert.equal((await app.call("send_request", { ...shop, requestId: "ping" })).specCheck.result, "mismatch");
  assert.ok(performance.now() - from < 3000);
});

test("a {{ that is never closed does not stop a send, a Course or a check of the names", async (t) => {
  const server = await openServer(t, (_req, res) => res.end("ok"));
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  const text = "{{" + " ".repeat(200000) + "x".repeat(1000), from = performance.now();
  const { status } = await app.call("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", bodyType: "text", body: text } });
  assert.equal(status, 200);
  await app.raw("set_request", { ...shop, name: "long", url: "{{baseUrl}}/" + text, body: text });
  await app.raw("get_request_context", { ...shop, requestId: "ping" });
  resolveRideUpstream(text, { values: {} });
  offVariablesUsed({ values: {}, disabled: ["a"] }, { body: text }, null);
  assert.ok(performance.now() - from < 4000);
  assert.equal(interpolate("{{ a }}{{a}}{{\ta\n}}", { a: "1" }), "111");
});
