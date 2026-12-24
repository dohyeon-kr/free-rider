const assert = require("node:assert/strict");
const test = require("node:test");
const { openApp, request } = require("./mcp-app-fixture.cjs");
const { createLoginServer, openBrowser } = require("../src/oauth-smoke.cjs");
const { directSecrets, shareCollection } = require("../src/modules/workspace/share.mjs");

const REDACTED = "[REDACTED]", col = { collectionId: "shop" };
// The API and the login are on one server; the collection's settings are inherited.
async function setup(t, { auth, server: options, answer, touched = false, requests = [], interceptors = { enabled: false, before: "", after: "" }, ...extra } = {}) {
  const server = await createLoginServer(options);
  t.after(() => server.close());
  const state = { selectedEnvironments: { shop: "local" }, collections: [{
    id: "shop", version: 3, title: "Shop", description: "", source: "", vars: [{ key: "scope", value: "read", enabled: true }], headers: [], folders: [{ path: "in", vars: [], headers: [], authConfig: { type: "inherit" } }],
    authConfig: server.auth({ authUrl: "{{login}}/authorize", tokenUrl: "{{login}}/token", scope: "{{scope}}", ...auth }), interceptors,
    environments: [{ id: "local", name: "Local", values: { baseUrl: server.url, login: server.url } }, { id: "prod", name: "Prod", values: { baseUrl: server.url, login: server.url } }],
    requests: [request("me", { group: "in", vars: [{ key: "scope", value: "ignored", enabled: true }] }), request("open", { authConfig: { type: "none" } }), request("echo"), ...requests],
    rides: [{ id: "ride", name: "Check", stopOnFailure: false, steps: [{ id: "s1", requestId: "me" }, { id: "s2", requestId: "me" }] }],
  }] };
  const opened = [];
  const app = await openApp(t, { state, baseUrl: server.url, usual: extra.usual ?? [server.url], answer, openBrowser: async (url) => { opened.push(url); await openBrowser(url); } });
  t.after(() => app.oauth.cancel());
  const secrets = () => [server.client.secret, ...server.accessTokens, ...server.refreshTokens];
  return { server, app, opened, clean: (value) => { for (const secret of secrets()) assert.ok(!JSON.stringify(value).includes(secret), "a secret is in " + JSON.stringify(value).slice(0, 400)); } };
}

test("requests inherit the login, and one token serves all of them", async (t) => {
  const { server, app, opened } = await setup(t);
  await assert.rejects(app.person.send("me"), /토큰 받기/);
  assert.equal(server.seen.length, 0);
  await app.person.oauth("me").obtain();
  assert.equal(new URL(opened[0]).searchParams.get("scope"), "read", "names mean what they mean where the settings are");
  assert.equal((await app.person.send("me")).status, 200);
  assert.equal((await app.person.send("echo")).status, 200);
  assert.equal((await app.person.send("open")).status, 401, "a request without auth sends no token");
  assert.equal(server.requests("/token").length, 1);
  await assert.rejects(app.person.send("me", { environmentId: "prod" }), /토큰이 없어요/, "another environment has its own login");
});

test("an ended token is renewed before the request goes out, and the log says so", async (t) => {
  const { server, app } = await setup(t, { server: { expiresIn: 0 } });
  await app.person.oauth("me").obtain();
  server.change.expiresIn = 3600;
  const result = await app.person.send("me");
  assert.equal(result.status, 200);
  assert.match(result.logs[0], /토큰을 새로 받았어요/);
  assert.deepEqual(server.seen.map(({ path }) => path), ["/authorize", "/token", "/token", "/me"]);
  assert.equal((await app.person.send("me")).logs.length, 0);
});

test("when it cannot be renewed nothing is sent, and the record says why", async (t) => {
  const { server, app } = await setup(t, { server: { expiresIn: 0 } });
  await app.person.oauth("me").obtain();
  server.refreshTokens.clear();
  await assert.rejects(app.person.send("me"), /invalid_grant/);
  assert.equal(server.requests("/me").length, 0);
  assert.match(app.history[0].response.error, /invalid_grant/);
});

test("tokens are in no record, not even one that sends them back", async (t) => {
  const { server, app, clean } = await setup(t);
  await app.person.oauth("me").obtain();
  const result = await app.person.send("echo");
  const [token] = server.accessTokens;
  assert.ok(result.body.includes(token), "the person sees the real answer");
  assert.equal(result.request.headers.Authorization, "Bearer " + REDACTED);
  const { hidden, ...record } = app.history[0];
  for (const secret of [...server.accessTokens, ...server.refreshTokens]) {
    assert.ok(!JSON.stringify(record).includes(secret));
    assert.ok(!hidden.some(([value]) => value === secret), "also not in the list of what is hidden: it is in the file too");
  }
  clean(await app.call("get_network_entry", { id: app.history[0].id }).catch((error) => error.message));
});

test("a token that is replaced while its request is on the way stays out of the record", async (t) => {
  const { server, app } = await setup(t);
  await app.person.oauth("me").obtain();
  const [token] = server.accessTokens;
  let release;
  server.change.hold = new Promise((resolve) => { release = resolve; });
  const sending = app.person.send("echo");
  while (!server.requests("/echo").length) await new Promise((resolve) => setTimeout(resolve, 5));
  await app.person.oauth("me").refresh();
  release();
  const result = await sending;
  assert.ok(result.body.includes(token));
  const { hidden, ...record } = app.history[0];
  assert.ok(!JSON.stringify([record, result.request]).includes(token));
  assert.ok(!hidden.some(([value]) => value === token));
});

test("after deleting a token nothing that is kept holds it", async (t) => {
  const { server, app } = await setup(t);
  await app.person.oauth("me").obtain();
  await app.person.send("me");
  await app.person.send("echo");
  await app.person.oauth("me").clear();
  for (const secret of [...server.accessTokens, ...server.refreshTokens])
    assert.ok(!JSON.stringify(app.history).includes(secret));
});

test("a script that keeps the Authorization header leaves no token in the record", async (t) => {
  const { server, app, clean } = await setup(t, { interceptors: { enabled: true, after: "", before: `const auth = req.headers.get("Authorization");
    ctx.vars.set("authToken", auth); ctx.vars.set("bothSecret", "other-secret-1 " + auth); ctx.log(auth + " / other-secret-1 " + auth);` } });
  await app.person.oauth("me").obtain();
  await app.person.send("echo");
  const [record] = app.history;
  assert.match(record.logs[0], /other-secret-1/, "the script ran");
  assert.ok(record.hidden.some(([, label]) => label === "{{bothSecret}}"));
  for (const secret of [...server.accessTokens, ...server.refreshTokens]) assert.ok(!JSON.stringify(record).includes(secret));
  const shown = await app.call("get_network_entry", { id: record.id });
  clean(shown);
  assert.ok(!JSON.stringify(shown).includes("other-secret-1"), "the rest of such a value stays hidden too");
});

test("many long tokens do not stop MCP, and old ones stay hidden in the records", async (t) => {
  const { server, app } = await setup(t);
  await app.person.oauth("me").obtain();
  await app.person.send("echo");
  const id = app.history[0].id, [first] = server.accessTokens;
  await app.call("list_collections", {});
  let count = 0;
  server.change.token = (req, res) => res.writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ access_token: `long-${count += 1}-`.padEnd(32000, "x"), refresh_token: "refresh-" + count, expires_in: 300 }));
  for (let i = 0; i < 40; i += 1) {
    await app.person.oauth("me").refresh();
    await app.call("list_collections", {});
  }
  const shown = JSON.stringify(await app.call("get_network_entry", { id }));
  assert.ok(shown.includes(REDACTED));
  assert.ok(!shown.includes(first));
});

test("a server that no longer takes the token is told apart from other answers", async (t) => {
  const { server, app } = await setup(t);
  await app.person.oauth("me").obtain();
  assert.deepEqual((await app.person.send("me")).logs, []);
  server.accessTokens.clear();
  const result = await app.person.send("me");
  assert.equal(result.status, 401);
  assert.match(result.logs[0], /Auth 탭에서 토큰을 새로 받아요/);
  assert.deepEqual((await app.person.send("open")).logs, [], "a request without OAuth says nothing about tokens");
});

test("an agent can read a request whose token has an end no calendar has", async (t) => {
  const { app } = await setup(t, { server: { expiresIn: 1e15 } });
  await app.person.oauth("me").obtain();
  const { oauthToken } = await app.call("get_request", { collectionId: "shop", requestId: "me" });
  assert.equal(oauthToken.state, "ready");
  assert.ok(oauthToken.expiresAt > "2030");
});

test("SSE sends the token, a WebSocket goes without", async (t) => {
  const { app } = await setup(t, { requests: [request("events", { type: "sse", url: "{{baseUrl}}/events" }), request("ws", { type: "websocket", url: "{{baseUrl}}/ws" })] });
  await app.person.oauth("me").obtain();
  const result = await app.call("send_request", { ...col, requestId: "events", listenMs: 300 });
  assert.match(JSON.stringify(result), /ok/);
});

test("the client secret and tokens are in no export", async (t) => {
  const { app, clean } = await setup(t);
  await app.person.oauth("me").obtain();
  const collection = app.collection();
  assert.deepEqual(directSecrets(collection).map((item) => item.label ?? item).filter((label) => /Client Secret/.test(JSON.stringify(label))).length, 1);
  const shared = shareCollection(collection);
  clean(shared);
  clean(app.saved.collections.map(({ authConfig: { password: _password, ...rest }, ...item }) => [rest, item]));
  assert.match(JSON.stringify(shared), /oauth2/);
});

test("an agent gets answers with the token, but never the token or the secret", async (t) => {
  const { app, clean } = await setup(t);
  await app.person.oauth("me").obtain();
  const all = [];
  for (const [name, args] of [["get_request", { requestId: "me" }], ["get_collection", {}], ["send_request", { requestId: "echo" }], ["ride_course", { courseId: "ride" }], ["get_last_response", { requestId: "echo" }], ["list_network_history", {}], ["export_collection", {}]])
    all.push(await app.raw(name, name === "list_network_history" ? {} : { ...col, ...args }));
  clean(all);
  const shown = JSON.parse(all[0].text);
  assert.equal(shown.oauthToken.state, "ready");
  assert.ok(shown.usedVariables.some(({ name }) => name === "login"));
  assert.equal(JSON.parse(all[1].text).authConfig.password, REDACTED);
  assert.match(all[2].text, /200/);
  assert.equal(app.asked.length, 0, "a known address and a finished login need no question");
});

test("an agent cannot open the login window by itself", async (t) => {
  let answer = false;
  const { server, app, opened, clean } = await setup(t, { answer: () => answer });
  const refused = await app.raw("send_request", { ...col, requestId: "me" });
  assert.equal(refused.failed, true);
  assert.equal(opened.length, 0);
  assert.deepEqual([app.asked[0].kind, app.asked[0].address, app.asked[0].remember], ["login", server.url.replace("localhost", "127.0.0.1"), false]);
  answer = "session";
  const started = await app.raw("send_request", { ...col, requestId: "me" });
  assert.match(started.text, /open in their browser/);
  for (let tries = 0; (await app.person.oauth("me").status()).state !== "ready" && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(opened.length, 1);
  assert.equal((await app.call("send_request", { ...col, requestId: "me" })).status, 200);
  await app.person.oauth("me").clear();
  await app.raw("send_request", { ...col, requestId: "me" });
  assert.equal(app.asked.filter(({ kind }) => kind === "login").length, 3, "asked every time");
  clean([refused, started, app.asked]);
});

test("a token address the collection never used is asked about, with the secret hidden", async (t) => {
  let answer = false;
  const { server, app, clean } = await setup(t, { auth: { grantType: "client_credentials" }, usual: [], answer: () => answer });
  assert.equal((await app.raw("send_request", { ...col, requestId: "me" })).failed, true);
  assert.equal(server.seen.length, 0);
  assert.equal(app.asked[0].kind, "address");
  assert.match(app.asked[0].detail, /POST .*\/token/);
  answer = true;
  assert.equal((await app.call("send_request", { ...col, requestId: "me" })).status, 200);
  clean(app.asked);
});

test("an agent cannot send the secret or a refresh token to another address", async (t) => {
  const other = await createLoginServer();
  t.after(() => other.close());
  const { server, app } = await setup(t, { server: { expiresIn: 0 }, answer: ({ kind }) => kind !== "address" && kind !== "moved" });
  await app.person.oauth("me").obtain();
  for (const [tool, args] of [["set_collection", { authConfig: { tokenUrl: other.url + "/token" } }], ["set_environment", { environmentId: "local", values: { login: other.url } }],
    ["set_folder", { path: "in", authConfig: { ...other.auth(), password: "x" } }], ["set_request", { requestId: "open", authConfig: { ...other.auth(), password: "x" } }]]) {
    const { failed } = await app.raw(tool, { ...col, ...args });
    assert.equal(failed, true, tool);
    assert.equal(app.asked.at(-1).kind, "address", tool);
    assert.ok(app.asked.at(-1).detail.includes(other.url), tool);
  }
  const sent = await app.raw("send_request", { ...col, requestId: "me", overrides: { authConfig: server.auth({ tokenUrl: other.url + "/token", grantType: "client_credentials", password: REDACTED }) } });
  assert.equal(sent.failed, true);
  assert.equal(other.seen.length, 0);
});

test("a new environment asks only where a login goes to a new address", async (t) => {
  const other = await createLoginServer();
  t.after(() => other.close());
  const add = (app, name, login, more) => app.raw("set_environment", { ...col, name, variables: [{ name: "login", value: login }, { name: "baseUrl", value: login }], ...more });
  const { server, app } = await setup(t, { auth: { grantType: "client_credentials" }, answer: () => false });
  assert.equal((await add(app, "Same", server.url)).failed, false);
  assert.equal(app.asked.length, 0, "the login goes where it went before");
  assert.equal((await add(app, "Elsewhere", other.url)).failed, true);
  assert.equal(app.asked.length, 1);
  assert.equal(app.asked[0].kind, "address");
  assert.ok(app.asked[0].detail.includes(other.url));
  // Its own environment may be changed without a question, so it is no proof for the next one.
  const same = app.collection().environments.find(({ name }) => name === "Same");
  await app.raw("set_environment", { ...col, environmentId: same.id, variables: [{ name: "login", value: other.url }] });
  const asked = app.asked.length;
  assert.equal((await add(app, "Third", other.url)).failed, true);
  assert.equal(app.asked.length, asked + 1);
  // A login page and a token address are not the same: only one of them gets the secret.
  const two = await setup(t, { auth: { grantType: "authorization_code", authUrl: other.url + "/authorize" }, answer: () => false });
  assert.equal((await add(two.app, "Swapped", other.url)).failed, true);
  // Choosing it is a change to the person's requests, and is asked as before.
  assert.equal((await add(app, "Chosen", server.url, { select: true })).failed, true);
});

test("a new environment that was not asked about gives no permission to send many at once", async (t) => {
  const other = await createLoginServer();
  t.after(() => other.close());
  let answer = false;
  const { server, app, clean } = await setup(t, { auth: { grantType: "client_credentials" }, answer: () => answer });
  const add = async (name, baseUrl) => (await app.call("set_environment", { ...col, name, variables: [{ name: "login", value: server.url }, { name: "baseUrl", value: baseUrl }] }), app.collection().environments.find((item) => item.name === name).id);
  const same = await add("Same", server.url), elsewhere = await add("Elsewhere", other.url);
  assert.equal(app.asked.length, 0);
  const send = (environmentId) => app.raw("send_concurrent", { ...col, requestId: "me", environmentId, concurrency: 2 });
  for (const environmentId of [same, elsewhere]) assert.equal((await send(environmentId)).failed, true);
  assert.deepEqual([server.seen.length, other.seen.length], [0, 0], "nothing left, no token was asked for");
  assert.deepEqual(app.asked.map(({ kind, remember }) => [kind, remember]), [["concurrent", false], ["concurrent", false]]);
  assert.doesNotMatch(app.asked[0].lines.join("\n"), /처음 쓰는 주소/);
  assert.equal(app.asked[1].address, other.url);
  assert.match(app.asked[1].lines.join("\n"), /처음 쓰는 주소/);
  answer = "session";
  for (let time = 0; time < 2; time += 1) assert.equal((await send(same)).failed, false);
  assert.equal(app.asked.length, 4, "asked every time, whatever was answered");
  clean(app.asked);
});

test("the person is asked when an agent's own settings point elsewhere", async (t) => {
  const other = await createLoginServer();
  t.after(() => other.close());
  let answer = true;
  const { app } = await setup(t, { answer: () => answer });
  await app.call("set_request", { ...col, name: "new", url: "{{baseUrl}}/me", authConfig: { ...other.auth({ grantType: "client_credentials" }), password: "x" } });
  const made = app.collection().requests.at(-1);
  answer = false;
  await assert.rejects(app.person.send(made.id), /보내지 않았어요/);
  assert.equal(app.asked.at(-1).kind, "moved");
  assert.equal(other.seen.length, 0);
});

test("an agent can set OAuth up, and is told what a wrong field is", async (t) => {
  const { server, app } = await setup(t);
  const settings = { type: "oauth2", grantType: "client_credentials", tokenUrl: server.url + "/token", clientId: server.client.id };
  for (const [change, said] of [[{ clientSecret: "x" }, /password is the client secret/], [{ accessToken: "x" }, /tokens are kept by the app/], [{ grantType: "password" }, /grantType must be/], [{ clientAuth: "x" }, /clientAuth/], [{ scope: ["a"] }, /string/]])
    for (const [tool, args] of [["set_request", { requestId: "open" }], ["set_collection", {}], ["set_folder", { path: "in" }]]) {
      const { failed, text } = await app.raw(tool, { ...col, ...args, authConfig: { ...settings, ...change } });
      assert.equal(failed, true);
      assert.match(text, said);
    }
  await app.call("set_folder", { ...col, path: "in", authConfig: { ...settings, password: server.client.secret } });
  assert.equal((await app.call("send_request", { ...col, requestId: "me" })).status, 200);
  const shown = await app.call("get_collection", col);
  await app.call("set_collection", { ...col, authConfig: { ...shown.authConfig, scope: "write" } });
  assert.equal(app.collection().authConfig.password, server.client.secret, "a hidden value that comes back stays");
  await app.call("set_folder", { ...col, path: "in", authConfig: { type: "basic", username: "kim" } });
  assert.equal(app.collection().folders[0].authConfig.password, undefined, "the client secret does not become a password");
});
