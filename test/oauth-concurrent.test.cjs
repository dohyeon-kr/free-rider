// Many sends of one request that needs an OAuth 2.0 login: one token for all of them, and it shows up nowhere.
const assert = require("node:assert/strict");
const test = require("node:test");
const { openApp, request } = require("./mcp-app-fixture.cjs");
const { until } = require("./until.cjs");
const { createStore } = require("../src/modules/concurrent/store.cjs");
const { KEPT_TEXT } = require("../src/modules/concurrent/wire.cjs");
const { tokenMask } = require("../src/modules/mcp/redact.cjs");
const { createLoginServer, openBrowser } = require("../src/oauth-smoke.cjs");

const REDACTED = "[REDACTED]", pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(t, { auth, server: options, interceptors = {}, usual, answer } = {}) {
  const server = await createLoginServer(options);
  t.after(() => server.close());
  const state = { selectedEnvironments: { shop: "local" }, collections: [{
    id: "shop", version: 3, title: "Shop", description: "", source: "", vars: [], headers: [], folders: [], rides: [],
    authConfig: server.auth(auth), interceptors: { enabled: !!(interceptors.before || interceptors.after), before: "", after: "", ...interceptors },
    environments: [{ id: "local", name: "Local", values: { baseUrl: server.url } }], requests: [request("me"), request("echo")],
  }] };
  const app = await openApp(t, { state, baseUrl: server.url, usual: usual || [server.url], answer, openBrowser });
  t.after(() => app.oauth.cancel());
  const config = (id, more = {}) => {
    const collection = app.collection();
    return { request: collection.requests.find((item) => item.id === id), collection, environment: collection.environments[0], interceptors: collection.interceptors,
      rows: [], ...more, options: { mode: "race", concurrency: 100, ...more.options } };
  };
  const start = async (id, more) => {
    const plan = await app.concurrent.plan(config(id, more));
    return { plan, ...await app.concurrent.start(plan.id) };
  };
  return { server, app, config, start, run: async (id, more) => { const { plan, id: runId } = await start(id, more); return { plan, ...await app.concurrent.wait(runId) }; },
    clean(value) { for (const secret of [server.client.secret, ...server.accessTokens, ...server.refreshTokens]) assert.ok(!JSON.stringify(value).includes(secret), "a secret is in " + JSON.stringify(value).slice(0, 300)); } };
}
const refreshes = (server) => server.requests("/token").filter(({ form }) => form.grant_type === "refresh_token");

test("a hundred at once renew an ended token once, together with a request sent alone", async (t) => {
  const { server, app, start } = await setup(t, { server: { expiresIn: 0 } });
  await app.person.oauth("me").obtain();
  server.change.expiresIn = 3600;
  let release;
  server.change.wait = new Promise((resolve) => { release = resolve; });
  const before = server.seen.length, { plan, id, waitsForToken } = await start("me");
  assert.equal(plan.tokenFrom, server.url, "the question says that a token comes first");
  assert.equal(waitsForToken, true);
  const alone = app.person.send("me");
  await until(() => refreshes(server).length, "a renewal at the login server");
  await pause(50);
  assert.deepEqual(server.seen.slice(before).map(({ path }) => path), ["/token"], "nothing else leaves before the token is there");
  release();
  const { phase, rows } = await app.concurrent.wait(id);
  assert.equal((await alone).status, 200);
  assert.equal(phase, "done");
  assert.deepEqual([rows.length, new Set(rows.map(({ status }) => status))], [100, new Set([200])]);
  assert.equal(refreshes(server).length, 1);
  assert.equal(server.requests("/me").length, 101);
  assert.deepEqual([...new Set(server.requests("/me").map(({ headers }) => headers.authorization))], ["Bearer " + [...server.accessTokens].at(-1)]);
});

test("a good token is used as it is, and Client Credentials gets one by itself", async (t) => {
  for (const [auth, login, wanted] of [[{}, true, 1], [{ grantType: "client_credentials" }, false, 1]]) {
    const { server, app, run } = await setup(t, { auth });
    if (login) await app.person.oauth("me").obtain();
    const { plan, rows } = await run("me", { options: { mode: "steady", concurrency: 10, total: 100 } });
    assert.equal(plan.tokenFrom, login ? "" : server.url);
    assert.equal(rows.filter(({ status }) => status === 200).length, 100);
    assert.equal(server.requests("/token").length, wanted);
    await run("me");
    assert.equal(server.requests("/token").length, wanted, "the next run uses the same one");
  }
});

test("without a login the question never comes, and nothing is sent", async (t) => {
  const { server, app, config } = await setup(t);
  await assert.rejects(app.concurrent.plan(config("me")), /토큰 받기를 눌러 로그인해요/);
  assert.equal(server.seen.length, 0);
  assert.equal(app.concurrent.busy(), false);
});

test("a token that cannot be renewed sends none of them, in both ways of sending, and says why", async (t) => {
  for (const options of [{}, { mode: "steady", concurrency: 10, total: 100 }]) {
    const { server, app, run, clean } = await setup(t, { server: { expiresIn: 0 } });
    await app.person.oauth("me").obtain();
    server.refreshTokens.clear();
    const { phase, error, rows } = await run("me", { options });
    assert.equal(phase, "failed");
    assert.match(error, /invalid_grant.*다시 로그인해요/);
    assert.deepEqual(new Set(rows.map(({ state }) => state)), new Set(["unsent"]));
    assert.equal(refreshes(server).length, 1, "tried once, not a hundred times");
    assert.equal(server.requests("/me").length, 0);
    assert.equal(app.events.at(-1).error, error, "the screen is told");
    assert.equal(app.concurrent.busy(), false);
    clean(app.events);
  }
});

test("stopping while the token is on its way sends nothing, and the new token is not lost", async (t) => {
  const { server, app, start } = await setup(t, { server: { expiresIn: 0 } });
  await app.person.oauth("me").obtain();
  server.change.expiresIn = 3600;
  let release;
  server.change.wait = new Promise((resolve) => { release = resolve; });
  const { id } = await start("me");
  await until(() => refreshes(server).length, "a renewal at the login server");
  app.concurrent.stop(id);
  assert.equal((await app.concurrent.wait(id)).phase, "stopped");
  release();
  server.change.wait = null;
  assert.equal((await app.person.send("me")).status, 200);
  assert.deepEqual([refreshes(server).length, server.requests("/me").length], [1, 1]);
});

test("the token is in nothing the screen gets, also when the server or a script repeats it", async (t) => {
  const { server, app, run, clean } = await setup(t, { interceptors: {
    before: 'ctx.log("before " + req.headers.get("Authorization"))',
    after: 'ctx.log("after " + req.headers.get("Authorization") + " " + res.body); throw Error("broken by " + req.headers.get("Authorization"))',
  } });
  await app.person.oauth("me").obtain();
  const rows = [{ token: "row-one" }, { token: "row-two" }];
  const { id, rows: sent, samples } = await run("echo", { rows, options: { concurrency: 4 } });
  const [token] = server.accessTokens;
  assert.equal(server.requests("/echo").filter(({ headers }) => headers.authorization === "Bearer " + token).length, 4, "a row called token does not replace it");
  assert.equal(sent.filter(({ scriptError }) => scriptError.includes(REDACTED)).length, 4);
  assert.ok(Object.values(samples).every(({ preview }) => preview));
  const items = await Promise.all(sent.map(({ index }) => app.concurrent.item(id, index)));
  assert.equal(new Headers(items[0].request.headers).get("Authorization"), "Bearer " + REDACTED);
  assert.ok(items[0].response.body.includes("Bearer " + REDACTED));
  assert.match(items[0].logs.join("\n"), /before Bearer \[REDACTED\]/);
  clean([app.events, items, sent, samples]);
  assert.deepEqual(rows, [{ token: "row-one" }, { token: "row-two" }], "the list stays as it was typed");
  assert.equal(app.history.some(({ request: { url } }) => url.endsWith("/echo")), false, "and Track has none of them");
});

test("no half of a token is left where a long body or its preview is cut", () => {
  const token = "access-" + "0123456789abcdef".repeat(4);
  for (const at of [512 * 1024 - 20, 180]) {
    const body = Buffer.from("x".repeat(at) + token + "y".repeat(700 * 1024)), store = createStore({ mask: tokenMask([token]) });
    store.sending({ index: 0, url: "http://127.0.0.1/", method: "POST", headers: {}, body: Buffer.from("x".repeat(64 * 1024 - 20) + token + "yy") });
    const { sample } = store.answered(0, { status: 200, statusText: "", headers: {}, setCookies: [], body: body.subarray(0, KEPT_TEXT), bytes: body.length, hash: "h", cut: true });
    const { request: sent, response } = store.read(0);
    for (const text of [sample.preview, response.body, sent.body]) assert.ok(!text.includes(token.slice(0, 8)), text.slice(-90));
    assert.equal(response.bodyTruncated, true);
  }
});

test("an AI tool: one question names the token server too, one token, and no secret in the answer", async (t) => {
  const login = await createLoginServer();
  t.after(() => login.close());
  let answer = false;
  const { server, app, clean } = await setup(t, { auth: { grantType: "client_credentials", tokenUrl: login.url + "/token" }, answer: () => answer });
  const args = { collectionId: "shop", requestId: "echo", concurrency: 100 };
  assert.match((await app.raw("send_concurrent", args)).text, /refused/);
  assert.deepEqual([login.seen.length, server.seen.length, app.asked.length], [0, 0, 1], "no token is fetched before the answer");
  assert.match(app.asked[0].lines.join("\n"), new RegExp(`먼저 ${login.url}에서 OAuth 2.0 토큰을 한 번 받아요[\\s\\S]*처음 쓰는 주소예요: ${login.url}`));
  answer = true;
  const result = await app.call("send_concurrent", args);
  assert.deepEqual([result.state, result.statuses], ["done", { 200: 100 }]);
  assert.deepEqual([login.requests("/token").length, server.requests("/echo").length, app.asked.length], [1, 100, 2]);
  const { text } = await app.raw("get_concurrent_result", { runId: result.runId, number: 1, includeRequests: true });
  assert.match(text, /\[REDACTED\]/);
  for (const secret of [...login.accessTokens, login.client.secret]) assert.ok(!JSON.stringify([result, text, app.asked]).includes(secret));
  clean([result, text]);
});

test("an AI tool without a login: the login is asked about, and a failed renewal is said at once", async (t) => {
  let allowed = [];
  const { server, app, clean } = await setup(t, { server: { expiresIn: 0 }, answer: ({ kind }) => allowed.includes(kind) });
  const args = { collectionId: "shop", requestId: "me", concurrency: 5 }, kinds = () => app.asked.splice(0).map(({ kind }) => kind);
  assert.equal((await app.raw("send_concurrent", args)).failed, true);
  assert.deepEqual(kinds(), ["login"], "how many is asked when there is something to send");
  assert.equal(server.seen.length, 0);
  allowed = ["login"];
  assert.match((await app.raw("send_concurrent", args)).text, /open in their browser. Nothing was sent/);
  await until(() => server.accessTokens.size && !app.oauth.signingIn(), "the end of the login");
  kinds();
  server.refreshTokens.clear();
  allowed = ["concurrent"];
  const { failed, text } = await app.raw("send_concurrent", args);
  assert.equal(failed, true);
  assert.deepEqual(kinds(), ["concurrent", "login"]);
  assert.deepEqual([refreshes(server).length, server.requests("/me").length], [1, 0]);
  clean(text);
  assert.equal(app.concurrent.busy(), false);
});
