// Sending one request many times at once as an AI tool: asked about every time, and nothing hidden gets out.
const test = require("node:test");
const assert = require("node:assert/strict");
const { MOCK_PORT, SECRETS, openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");
const { until } = require("./until.cjs");

const shop = { collectionId: "shop" };
function plain(baseUrl) {
  const state = workspace(baseUrl), [col] = state.collections;
  Object.assign(col, { headers: [], folders: [], rides: [], interceptors: { enabled: false, before: "", after: "" }, authConfig: { type: "none" },
    requests: [request("ping"), request("coupon", { method: "POST", body: '{"code":"WELCOME"}' }), request("me", { headers: [{ key: "X-Api-Key", value: "{{API_KEY}}", enabled: true }, { key: "Authorization", value: "Bearer {{token}}", enabled: true }, { key: "X-Number", value: "{{$index}}", enabled: true }] })] });
  return state;
}

test("every run is asked about, with method, address and count, and there is no standing permission", async (t) => {
  let given = 0;
  const server = await openServer(t, (req, res) => { const first = given++ === 0; res.statusCode = first ? 200 : 409; res.end(first ? '{"coupon":1}' : '{"error":"used"}'); });
  let answer = false;
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url), answer: () => answer });
  const args = { ...shop, requestId: "coupon", concurrency: 8, expect: { target: "2xx", count: 1 } };
  assert.match((await app.raw("send_concurrent", args)).text, /The user refused/);
  assert.equal(server.seen.length, 0, "nothing left before the answer");
  const [question] = app.asked;
  assert.deepEqual([question.kind, question.address, question.remember], ["concurrent", server.url, false]);
  assert.match(question.title, /8개/);
  assert.equal(question.lines[0], `POST ${server.url}/coupon · 8개`);
  assert.match(question.lines.join("\n"), /한꺼번에[\s\S]*데이터를 바꿀 수 있어요/);
  assert.doesNotMatch(question.lines.join("\n"), /이 컴퓨터가 아닌|처음 쓰는 주소/);

  answer = "session"; // The page cannot turn this into a standing permission either.
  const result = await app.call("send_concurrent", args);
  assert.equal(server.seen.length, 8);
  assert.deepEqual([result.state, result.statuses, result.verdict.result], ["done", { 200: 1, 409: 7 }, "pass"]);
  assert.deepEqual(result.bodyGroups.map(({ status, count, body }) => [status, count, body]), [[409, 7, '{"error":"used"}'], [200, 1, '{"coupon":1}']]);
  assert.deepEqual([result.request, result.environment], [[`POST ${server.url}/coupon`], "Local"], "what was sent, also when the saved request changes later");
  assert.equal(typeof result.sendSpreadMs, "number");
  assert.match(result.note, /not known/);
  const again = await app.call("send_concurrent", args);
  assert.equal(app.asked.length, 3, "asked again");
  assert.equal(again.verdict.result, "fail");
  assert.deepEqual(app.states.at(-1).remembered, []);
  assert.equal(app.history.some(({ request: sent }) => sent.url.endsWith("/coupon")), false, "Track is not filled with them");
});

test("a server the collection never used is named in the same question and then known", async (t) => {
  const server = await openServer(t), stranger = await openServer(t);
  let allow = false;
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url), answer: () => allow });
  const args = { ...shop, requestId: "ping", concurrency: 2, overrides: { url: stranger.url + "/x" } };
  assert.equal((await app.raw("send_concurrent", args)).failed, true);
  assert.equal(stranger.seen.length, 0);
  assert.equal(app.asked.length, 1);
  assert.equal(app.asked[0].address, stranger.url);
  assert.match(app.asked[0].lines.join("\n"), /처음 쓰는 주소/);
  allow = true;
  await app.call("send_concurrent", args);
  assert.equal(app.asked.length, 2, "one question for both");
  assert.doesNotMatch((await app.raw("send_concurrent", args), app.asked.at(-1).lines.join("\n")), /처음 쓰는 주소/);
  assert.equal(app.asked.length, 3, "but how many times is asked anyway");
});

test("behind our Mock server the question names the server the calls reach", async (t) => {
  const server = await openServer(t), stranger = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url), answer: ({ kind }) => kind !== "concurrent" });
  const { id: collectionId } = await app.call("set_collection", { title: "Mine", baseUrl: stranger.url });
  await app.call("start_mock_server", { collectionId });
  assert.equal((await app.raw("send_concurrent", { ...shop, requestId: "ping", concurrency: 2, overrides: { url: `http://localhost:${MOCK_PORT}/x` } })).failed, true);
  assert.equal(app.asked.at(-1).address, stranger.url);
  assert.match(app.asked.at(-1).lines.join("\n"), /Mock 서버가/);
  assert.equal(stranger.seen.length, 0);
});

test("each request takes its own row, and one of them can be read in full without its secret", async (t) => {
  const server = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  const { runId } = await app.call("send_concurrent", { ...shop, requestId: "me", concurrency: 3, data: [{ token: "first-user-token" }, { token: "{{API_KEY}}" }] });
  assert.deepEqual(server.seen.map(({ headers }) => `${headers["x-number"]} ${headers.authorization}`).sort(),
    ["1 Bearer first-user-token", "2 Bearer {{API_KEY}}", "3 Bearer first-user-token"], "a row is taken as it is written");
  const { text } = await app.raw("get_concurrent_result", { runId, number: 1, maxBodyChars: 5000 });
  assert.equal(text.includes(SECRETS.API_KEY), false);
  const one = JSON.parse(text);
  assert.deepEqual([one.number, one.state, one.status, one.request.method], [1, "done", 200, "GET"]);
  assert.match(one.body, /"x-number"/);
  const all = await app.call("get_concurrent_result", { runId, includeRequests: true });
  assert.deepEqual(all.requests.map(({ number, status }) => [number, status]), [[1, 200], [2, 200], [3, 200]]);
  assert.match((await app.raw("get_concurrent_result", { runId, number: 4 })).text, /from 1 to 3/);
});

test("steady runs can be stopped, by the tool and by turning MCP off, and the person's runs stay theirs", async (t) => {
  const server = await openServer(t, () => {}); // Never answers.
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  const start = app.call("send_concurrent", { ...shop, requestId: "ping", mode: "steady", concurrency: 2, total: 50 });
  const { runId, state, next } = await start;
  assert.equal(state, "running");
  assert.match(next, /get_concurrent_result/);
  assert.match((await app.raw("send_concurrent", { ...shop, requestId: "ping" })).text, /already being sent/);
  const stopped = await app.call("stop_concurrent", { runId });
  assert.deepEqual([stopped.state, stopped.sent, stopped.unsent, stopped.noResponse], ["stopped", 2, 48, 2]);
  assert.equal(server.seen.length, 2);

  const col = app.collection();
  const own = await app.concurrent.start((await app.concurrent.plan({ request: { ...col.requests[0], url: server.url + "/own" }, environment: col.environments[0], collection: col, options: { concurrency: 1 } })).id);
  assert.match((await app.raw("get_concurrent_result", { runId: own.id })).text, /Run not found/);
  app.concurrent.stop(own.id);
  await app.concurrent.wait(own.id);

  const before = server.seen.length;
  const second = app.raw("send_concurrent", { ...shop, requestId: "ping", mode: "steady", concurrency: 2, total: 50 });
  await until(() => server.seen.length >= before + 2, "2 more requests at the server");
  await app.mcp.toggle(false);
  await second.catch(() => {});
  await until(() => !app.concurrent.busy(), "the end of the run");
  assert.equal(server.seen.length, before + 2);
});

test("wrong arguments are said before the question", async (t) => {
  const server = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  for (const [args, wanted] of [
    [{ concurrency: 101 }, /100/], [{ mode: "steady", total: 1001 }, /1000/], [{ total: 50 }, /mode steady/],
    [{ expect: { target: "abc", count: 1 } }, /./], [{ data: ["a"] }, /./], [{ overrides: { url: "{{missing}}/x" } }, /missing/],
  ]) {
    const { failed, text } = await app.raw("send_concurrent", { ...shop, requestId: "ping", ...args });
    assert.ok(failed, JSON.stringify(args));
    assert.match(text, wanted);
  }
  assert.deepEqual([app.asked.length, server.seen.length], [0, 0]);
  const { usedVariables } = await app.call("get_request", { ...shop, requestId: "me" });
  assert.deepEqual(usedVariables.find(({ name }) => name === "$index"), { name: "$index", source: "number of the request" });
});
