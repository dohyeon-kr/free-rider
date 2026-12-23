const test = require("node:test");
const assert = require("node:assert/strict");
const { createWire } = require("../src/modules/concurrent/wire.cjs");
const { summarize } = require("../src/modules/concurrent/results.mjs");
const { config, open, pause, request, shop, shop2 } = require("./concurrent-fixture.cjs");

test("ten claims at one moment all get the coupon of a server that checks too late", async (t) => {
  const server = await shop(t), { run } = open(t);
  const result = await run(config(server.url));
  const summary = summarize(result.rows, { expect: { target: "2xx", op: "exactly", count: 1 } });
  assert.equal(result.phase, "done");
  assert.equal(server.seen.length, 10);
  assert.equal(server.most(), 10, "all ten were open at once");
  assert.equal(server.connections(), 10, "each has its own HTTP/1.1 connection");
  assert.equal(result.protocol, "HTTP/1.1");
  assert.deepEqual(summary.statuses, [{ status: 201, count: 10 }]);
  assert.deepEqual(summary.verdict, { result: "fail", count: 10, unknown: 0 });
  assert.equal(summary.bodies.length, 1, "ids and times do not split the group");
  assert.equal(summarize(result.rows, { loose: false }).bodies.length, 10);
  assert.ok(summary.spread < 50, `sent within ${summary.spread} ms`);
});

test("a server that takes the coupon first gives one", async (t) => {
  const server = await shop(t, { safe: true }), { run, concurrent } = open(t);
  const result = await run(config(server.url));
  const summary = summarize(result.rows, { expect: { target: "2xx", op: "exactly", count: 1 } });
  assert.deepEqual(summary.statuses, [{ status: 409, count: 9 }, { status: 201, count: 1 }]);
  assert.equal(summary.verdict.result, "pass");
  const winner = result.rows.find(({ status }) => status === 201);
  const item = await concurrent.item(result.id, winner.index);
  assert.equal(item.request.method, "POST");
  assert.equal(item.request.headers["User-Agent"], "test");
  assert.equal(item.request.body, '{"code":"WELCOME"}');
  assert.equal(JSON.parse(item.response.body).ok, true);
});

test("the connections are open before anything complete is sent", async (t) => {
  const net = require("node:net"), arrivals = [];
  const server = net.createServer((socket) => {
    const parts = [];
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      parts.push([performance.now(), String(chunk)]);
      const text = parts.map(([, part]) => part).join("");
      if (text.includes("\r\n\r\n") && text.endsWith("}")) { arrivals.push(parts); socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"); }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { run } = open(t);
  const result = await run(config(`http://127.0.0.1:${server.address().port}`));
  assert.equal(result.rows.filter(({ status }) => status === 200).length, 10);
  for (const [first, second] of arrivals) {
    assert.ok(!first[1].includes("\r\n\r\n"), "the headers are not complete at first");
    assert.equal(second[1], '\n{"code":"WELCOME"}');
    assert.ok(second[0] - first[0] > 50);
  }
});

test("a long body is there first, except for its last byte", async (t) => {
  const server = await shop(t, { answer: (_req, res, body) => res.end(String(body.length)) }), { run, concurrent } = open(t);
  const result = await run(config(server.url, { request: { body: JSON.stringify({ text: "가".repeat(100_000) }) } }));
  assert.equal(result.rows.filter(({ status }) => status === 200).length, 10);
  const item = await concurrent.item(result.id, 0);
  assert.equal(item.response.body, String(JSON.stringify({ text: "가".repeat(100_000) }).length));
  assert.equal(item.request.bodyTruncated, true);
});

test("each request has its number and its line of the list", async (t) => {
  const server = await shop(t, { answer: (_req, res) => res.end("ok") }), { run } = open(t);
  await run(config(server.url, {
    request: { url: "{{baseUrl}}/claim/{{$index}}", headers: [{ key: "Authorization", value: "Bearer {{token}}", enabled: true }] },
    environment: { token: "shared" }, rows: [{ token: "a" }, { token: "b" }, { token: "c" }], options: { mode: "race", concurrency: 5 },
  }));
  assert.deepEqual(server.seen.map(({ url, headers }) => `${url} ${headers.authorization}`).sort(),
    ["/claim/1 Bearer a", "/claim/2 Bearer b", "/claim/3 Bearer c", "/claim/4 Bearer a", "/claim/5 Bearer b"]);
});

test("a request with a number can still be sent alone", async (t) => {
  const server = await shop(t, { answer: (_req, res) => res.end("ok") }), { sender } = open(t);
  const { request: one, environment, collection } = config(server.url, { request: { url: "{{baseUrl}}/claim/{{$index}}" } });
  await sender.send({ request: one, environment, collection, interceptors: {} });
  assert.equal(server.seen[0].url, "/claim/1");
});

test("scripts, cookies and captured values of one request do not reach another", async (t) => {
  const server = await shop(t, { answer: (req, res) => { res.setHeader("Set-Cookie", `sid=${req.url.slice(1)}`); res.end(JSON.stringify({ token: "t" + req.url.slice(1), got: req.headers["x-mark"] })); } });
  const { run, runtime, concurrent, tracked } = open(t, { cookies: async () => [{ name: "theme", value: "dark" }, { name: "sid", value: "mine" }] });
  const result = await run(config(server.url, {
    request: { url: "{{baseUrl}}/{{$index}}", extract: { token: "token" }, headers: [{ key: "Cookie", value: "sid=row{{$index}}", enabled: true }] },
    interceptors: {
      before: 'if (ctx.vars.get("mark")) throw Error("leaked"); ctx.vars.set("mark", ctx.vars.get("$index")); req.headers.set("X-Mark", ctx.vars.get("mark"));',
      after: 'if (res.json().got !== ctx.vars.get("mark") || res.json().token !== ctx.vars.get("token")) throw Error("mixed"); ctx.log("saw " + ctx.vars.get("token"));',
    },
    options: { mode: "steady", concurrency: 8, total: 24 },
  }));
  assert.equal(result.rows.filter(({ state, scriptError }) => state === "done" && !scriptError).length, 24, JSON.stringify(result.rows.find(({ scriptError }) => scriptError)));
  for (const { url, headers } of server.seen) {
    assert.equal(headers["x-mark"], url.slice(1));
    assert.equal(headers.cookie, `sid=row${url.slice(1)}; theme=dark`);
  }
  assert.deepEqual((await concurrent.item(result.id, 3)).logs, ["saw t4"]);
  assert.deepEqual(runtime.captured(), [], "nothing is left for the next request");
  assert.deepEqual(tracked, [], "Track is not filled with them");
});

test("the script of one request that fails says so and stops everything before it is sent", async (t) => {
  const server = await shop(t), { concurrent } = open(t);
  const input = config(server.url, { interceptors: { before: 'if (ctx.vars.get("$index") === "7") throw Error("no seven");' } });
  const { targets } = await concurrent.plan(input), { id } = await concurrent.start(input, { targets });
  const result = await concurrent.wait(id);
  assert.equal(result.phase, "failed");
  assert.match(result.error, /no seven/);
  assert.equal(server.seen.length, 0);
  assert.ok(result.rows.every(({ state }) => state === "unsent"));

  const { run } = open(t), steady = await run({ ...input, options: { mode: "steady", concurrency: 4, total: 12 } });
  assert.deepEqual([steady.phase, server.seen.length], ["done", 11], "when they are not one moment, only that one is missing");
  assert.match(steady.rows[6].error, /no seven/);
  assert.equal(steady.rows[6].state, "failed");
});

test("steady keeps no more than the number in flight and reuses connections", async (t) => {
  const server = await shop(t, { answer: async (_req, res) => { await pause(5); res.end("ok"); } }), { run, events } = open(t);
  const result = await run(config(server.url, { options: { mode: "steady", concurrency: 10, total: 200 } }));
  assert.equal(server.seen.length, 200);
  assert.equal(server.most(), 10);
  assert.equal(server.connections(), 10);
  assert.ok(result.rows.every(({ status }) => status === 200));
  assert.ok(events.length < 60, `${events.length} updates for the window`);
});

test("a script does not hold steady requests back: all are made ready first", async (t) => {
  const server = await shop(t, { answer: async (_req, res) => { await pause(300); res.end("ok"); } }), { run, events } = open(t);
  const result = await run(config(server.url, { interceptors: { before: 'req.headers.set("X-Mark", ctx.vars.get("$index"))', after: "ctx.log(res.status)" }, options: { mode: "steady", concurrency: 12, total: 24 } }));
  assert.equal(server.most(), 12);
  assert.equal(new Set(server.seen.map(({ headers }) => headers["x-mark"])).size, 24);
  assert.ok(result.rows.every(({ status }) => status === 200));
  assert.ok(events.some(({ phase, prepared }) => phase === "preparing" && prepared === 20), "the window hears how far it is");
});

test("stopping sends nothing more, and says which ones got no answer", async (t) => {
  const server = await shop(t, { answer: (_req, res) => setTimeout(() => res.end("late"), 5000).unref() }), { concurrent } = open(t);
  const input = config(server.url, { options: { mode: "steady", concurrency: 4, total: 50 } });
  const { targets } = await concurrent.plan(input), { id } = await concurrent.start(input, { targets });
  while (server.seen.length < 4) await pause(5);
  concurrent.stop(id);
  const result = await concurrent.wait(id);
  await pause(100);
  assert.equal(result.phase, "stopped");
  assert.equal(server.seen.length, 4);
  const states = Object.groupBy(result.rows, ({ state }) => state);
  assert.deepEqual([states.lost.length, states.unsent.length], [4, 46]);
  const summary = summarize(result.rows, { expect: { target: "2xx", op: "exactly", count: 1 } });
  assert.equal(summary.verdict.result, "unknown");
  assert.equal(concurrent.busy(), false);
});

test("stopping while it is still made ready sends nothing", async (t) => {
  const server = await shop(t), { concurrent } = open(t);
  const input = config(server.url, { interceptors: { before: "let x=0; for (let i=0;i<1e5;i++) x+=i;" }, options: { mode: "race", concurrency: 60 } });
  const { targets } = await concurrent.plan(input), { id } = await concurrent.start(input, { targets });
  await pause(80);
  concurrent.stop(id);
  assert.equal((await concurrent.wait(id)).phase, "stopped");
  await pause(200);
  assert.equal(server.seen.length, 0);
});

test("a script cannot take them somewhere that was not agreed to", async (t) => {
  const agreed = await shop(t), other = await shop(t), { run } = open(t);
  const result = await run(config(agreed.url, { interceptors: { before: `if (ctx.vars.get("$index") === "3") req.url = "${other.url}/steal";` } }));
  assert.equal(result.phase, "failed");
  assert.match(result.error, /확인한 곳이 아닌/);
  assert.equal(agreed.seen.length + other.seen.length, 0);
});

test("the plan says where they go, how many, and whether that is this computer", async (t) => {
  const { concurrent } = open(t);
  const { targets } = await concurrent.plan(config("https://api.example.com", { request: { url: "{{baseUrl}}/users/{{$index}}?key=abc", method: "DELETE" } }));
  assert.deepEqual(targets, [{ method: "DELETE", origin: "https://api.example.com", path: "/users/1", paths: 10, count: 10, local: false, passedTo: "" }]);
  assert.equal((await concurrent.plan(config("http://localhost:3000"))).targets[0].local, true);
  await assert.rejects(concurrent.plan(config("http://localhost:3000", { request: { url: "{{baseUrl}}/{{nobody}}" } })), /nobody/);
});

test("our own Mock server is not this computer when it passes requests on", async (t) => {
  const { concurrent } = open(t, { through: ({ url }) => url.includes("/passed") ? "https://api.example.com/passed" : null });
  const [passed] = (await concurrent.plan(config("http://127.0.0.1:4010", { request: { url: "{{baseUrl}}/passed" } }))).targets;
  assert.deepEqual([passed.local, passed.passedTo], [false, "https://api.example.com"]);
});

test("an address behind a proxy is not sent around it", async (t) => {
  const server = await shop(t), { concurrent } = open(t, { proxyFor: async () => "PROXY proxy.example:8080" });
  const input = config(server.url);
  await assert.rejects(concurrent.start(input, { targets: (await concurrent.plan(input)).targets }), /프록시/);
  assert.equal(server.seen.length, 0);
  assert.equal(concurrent.busy(), false);
});

test("a server that is not there, one that hangs up and one that never answers", async (t) => {
  const { run } = open(t, { timeoutMs: 300 });
  const gone = await run(config("http://127.0.0.1:1"));
  assert.ok(gone.rows.every(({ state, error }) => state === "failed" && /연결할 수 없습니다/.test(error)), gone.rows[0].error);
  const steady = await run(config("http://127.0.0.1:1", { options: { mode: "steady", concurrency: 5, total: 100 } }));
  assert.equal(steady.rows.filter(({ state }) => state === "failed").length, 100);
  const rude = await shop(t, { answer: (req) => req.socket.destroy() });
  assert.ok((await run(config(rude.url))).rows.every(({ state, error }) => state === "lost" && /연결을 끊었습니다/.test(error)));
  const silent = await shop(t, { answer: () => {} });
  assert.ok((await run(config(silent.url))).rows.every(({ state, error }) => state === "lost" && /응답이 끝나지 않아/.test(error)));
});

test("a redirect is shown as it came and not followed", async (t) => {
  const server = await shop(t, { answer: (_req, res) => { res.writeHead(302, { Location: "/next" }); res.end(); } }), { run } = open(t);
  assert.ok((await run(config(server.url))).rows.every(({ status }) => status === 302));
  assert.equal(server.seen.length, 10);
});

test("compressed answers are read, and equal ones are one group", async (t) => {
  const zlib = require("node:zlib");
  const server = await shop(t, { answer: (_req, res, _body, count) => {
    const encoding = ["gzip", "br", "deflate"][count % 3];
    res.setHeader("Content-Encoding", encoding);
    res.end({ gzip: zlib.gzipSync, br: zlib.brotliCompressSync, deflate: zlib.deflateSync }[encoding]("같은 본문"));
  } }), { run, concurrent } = open(t);
  const result = await run(config(server.url));
  assert.equal(summarize(result.rows, { loose: false }).bodies.length, 1);
  assert.equal((await concurrent.item(result.id, 0)).response.body, "같은 본문");
});

/* ---- HTTP/2 ---- */

const items = (url, count, body = "") => Array.from({ length: count }, (_, index) => ({ index, url: `${url}/claim?n=${index}`, method: body ? "POST" : "GET", headers: { "X-Row": String(index), Connection: "close" }, body: Buffer.from(body) }));
async function overWire(t, server, work, options = {}) {
  const sent = new Map(), done = new Map(), failed = new Map();
  const wire = createWire({ ca: () => [server.cert], on: { sent: (index, at) => sent.set(index, at), done: (index, answer) => done.set(index, answer), failed: (index, error) => failed.set(index, error) }, ...options });
  t.after(() => wire.close());
  const spans = await work(wire);
  return { wire, sent, done, failed, spans };
}

test("HTTP/2 carries a hundred in one connection and one write", async (t) => {
  const server = await shop2(t);
  const { wire, done, sent, spans } = await overWire(t, server, (wire) => wire.race(items(server.url, 100)));
  assert.equal(done.size, 100);
  assert.equal(server.connections(), 1);
  assert.equal(wire.info.protocol, "HTTP/2");
  assert.equal(wire.info.oneWrite, true);
  assert.equal(new Set(sent.values()).size, 1);
  assert.equal(spans[0].last - spans[0].first, 0);
  assert.equal(server.seen[0].headers.connection, undefined);
});

test("HTTP/2 sends long bodies first and ends them together", async (t) => {
  const server = await shop2(t);
  const { done } = await overWire(t, server, (wire) => wire.race(items(server.url, 20, "x".repeat(20_000))));
  assert.equal(done.size, 20);
  assert.ok(server.seen.every(({ body }) => body.length === 20_000));
  const began = Math.max(...server.seen.map(({ at }) => at)), ended = Math.min(...server.seen.map(({ ended: at }) => at));
  assert.ok(ended > began, "none was complete before all had begun");
});

test("HTTP/2 opens another connection when a server allows fewer at once", async (t) => {
  const server = await shop2(t, { settings: { maxConcurrentStreams: 8 } });
  const { done } = await overWire(t, server, (wire) => wire.race(items(server.url, 20)));
  assert.equal(done.size, 20);
  assert.equal(server.connections(), 3);
});

test("HTTP/2 keeps the number in flight as well", async (t) => {
  const server = await shop2(t), list = items(server.url, 60, "x");
  const { done } = await overWire(t, server, (wire) => wire.steady(async () => list.shift() || null, 10));
  assert.equal(done.size, 60);
  assert.equal(server.connections(), 1);
});

test("a certificate nobody trusts is refused, in the app's own words", async (t) => {
  const server = await shop2(t), { run } = open(t);
  const result = await run(config(server.url));
  assert.ok(result.rows.every(({ state, error }) => state === "failed" && /인증서를 신뢰할 수 없습니다/.test(error)), result.rows[0].error);
  assert.equal(server.seen.length, 0);
});
