// Nothing an AI tool or a server sends may keep the app busy.
const test = require("node:test");
const assert = require("node:assert/strict");
const { openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");
const { createMasker, redactDiff, redactNetworkEntry, redactScript } = require("../src/modules/mcp/redact.cjs");
const { offVariablesUsed } = require("../src/modules/env/active.mjs");
const { interpolate } = require("../src/modules/runner/request.cjs");
const { responseFor } = require("../src/modules/mock/schema.cjs");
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
  const { specCheck } = await app.call("send_request", { ...shop, requestId: "ping" });
  assert.equal(specCheck.result, "unknown", "a check that was given up says so, and is not called a mismatch");
  assert.match(specCheck.detail, /too long/);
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

test("many items with a bad pattern are given up on once per answer, not once per item", async (t) => {
  const server = await openServer(t, (_req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(Array.from({ length: 600 }, () => "a".repeat(40) + "!"))); });
  const schema = { type: "array", items: { type: "string", pattern: "^(a+)+$" } }, responses = { 200: { content: { "application/json": { schema } } } };
  const state = plain(server.url);
  state.collections[0].requests = Array.from({ length: 12 }, (_, index) => request("r" + index, { responses }));
  state.collections[0].requests.push(request("fine", { responses: { 200: { content: { "application/json": { schema: { type: "array", items: { type: "string", pattern: "!$" } } } } } } }));
  const app = await openApp(t, { baseUrl: server.url, state });
  let from = performance.now();
  assert.equal((await app.call("send_request", { ...shop, requestId: "r0" })).specCheck.result, "unknown");
  assert.ok(performance.now() - from < 3000);
  for (const { id } of state.collections[0].requests) await app.person.send(id);
  from = performance.now();
  const { matched, mismatched, results, notChecked } = await app.call("check_responses", shop);
  assert.ok(performance.now() - from < 5000);
  assert.deepEqual([mismatched, results.filter(({ result }) => result === "mismatch").length], [0, 0], "nothing is called wrong that was not checked");
  assert.equal(matched + notChecked.length, 13);
  assert.match(notChecked[0].reason, /too long/);
  // The same for a Mock answer.
  assert.throws(() => responseFor({ responses }, { status: 200, responseMode: "custom", body: JSON.stringify(Array.from({ length: 600 }, () => "a".repeat(40) + "!")) }), /too long/);
});

// A collection with long lists, and a spec with two patterns for each item.
async function longLists(t, count, items) {
  const server = await openServer(t, (_req, res) => { res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(Array.from({ length: items }, () => ({ phone: "010-1234-5678", zip: "04524" })))); });
  const schema = { type: "array", items: { type: "object", properties: { phone: { type: "string", pattern: "^\\d{3}-\\d{4}-\\d{4}$" }, zip: { type: "string", pattern: "^\\d{5}$" } } } };
  const state = plain(server.url);
  state.collections[0].requests = Array.from({ length: count }, (_, index) => request("r" + index, { responses: { 200: { content: { "application/json": { schema } } } } }));
  const app = await openApp(t, { baseUrl: server.url, state });
  await Promise.all(state.collections[0].requests.map(({ id }) => app.person.send(id)));
  return app;
}

test("a collection with many long lists is checked to the end, and the app stays usable meanwhile", async (t) => {
  const app = await longLists(t, 100, 120);
  let last = performance.now(), longest = 0;
  const turn = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 1);
  const { matched, mismatched, notChecked } = await app.call("check_responses", shop);
  clearInterval(turn);
  assert.deepEqual([matched, mismatched, notChecked], [100, 0, []]);
  assert.ok(longest < 1000, `the app waited ${Math.round(longest)}ms`);
});

test("what one check_responses call has no time for is named, and can be checked on its own", async (t) => {
  const app = await longLists(t, 6, 2);
  // Every look at the clock takes 4 seconds, so the time is over after a few requests.
  const real = performance.now.bind(performance);
  let looks = 0;
  const clock = t.mock.method(performance, "now", () => real() + (looks += 1) * 4000);
  const { matched, mismatched, notChecked } = await app.call("check_responses", shop);
  clock.mock.restore();
  assert.equal(mismatched, 0);
  assert.equal(matched + notChecked.length, 6);
  const left = notChecked.at(-1);
  assert.match(left.reason, /ran out of time.*requestId/);
  assert.equal((await app.call("check_responses", { ...shop, requestId: left.requestId })).matched, 1);
});

test("a long value of one letter in a body of the same letter is found in a moment", () => {
  const value = "a".repeat(40000), mask = createMasker([{ value: value + "b", label: "{{LONG}}" }, { value: "a".repeat(2000) + "c", label: "{{LESS}}" }]);
  const from = performance.now();
  const body = "a".repeat(500000);
  assert.equal(mask(body), body);
  assert.equal(mask(body + "b!"), "a".repeat(460000) + "{{LONG}}!");
  assert.ok(performance.now() - from < 4000);
});

test("names that fill each other over and over do not stop the app, and are not let through", async (t) => {
  const server = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url), answer: () => false });
  const bomb = Array.from({ length: 40 }, (_, index) => ({ key: "p" + index, value: `{{p${index + 1}}}{{p${index + 1}}}`, enabled: true }));
  bomb.push({ key: "p40", value: "x", enabled: true });
  const from = performance.now();
  await app.call("set_request", { ...shop, name: "bomb", url: "http://{{p0}}/", query: bomb });
  const { failed, text } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { url: "{{baseUrl}}/{{p0}}", query: bomb } });
  assert.equal(failed, true);
  assert.match(text, /너무 길어/);
  const { failed: body, text: why } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", bodyType: "text", vars: [{ key: "big", value: "y".repeat(1000000), enabled: true }], body: "{{big}}".repeat(1000) } });
  assert.deepEqual([body, /너무 길어/.test(why)], [true, true]);
  // The person's own request sent there instead: the address cannot be worked out, so it is asked.
  const moved = await app.raw("set_request", { ...shop, requestId: "ping", url: "http://{{p0}}/", query: bomb });
  assert.equal(moved.failed, true);
  assert.deepEqual([app.asked.length, app.asked[0].kind], [1, "address"]);
  assert.match(app.asked[0].detail, /확인할 수 없/);
  assert.equal(server.seen.length, 0);
  assert.ok(performance.now() - from < 5000);
});
