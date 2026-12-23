const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createOAuth } = require("../src/modules/auth/oauth.cjs");
const { TokenStore } = require("../src/modules/auth/token-store.cjs");
const { callbackAddress, waitForCallback } = require("../src/modules/auth/loopback.cjs");
const { mergeAuth, switchAuth } = require("../src/modules/auth/config.mjs");
const { hasAuthOwner } = require("../src/modules/runner/context.cjs");
const { createLoginServer, openBrowser } = require("../src/oauth-smoke.cjs");

const codec = { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text).reverse(), decryptString: (bytes) => Buffer.from(bytes).reverse().toString() };
async function setup(t, { server: options, ...extra } = {}) {
  const server = await createLoginServer(options);
  t.after(() => server.close());
  const clock = { now: Date.now() }, opened = [];
  const oauth = createOAuth({ store: new TokenStore(), now: () => clock.now, openBrowser: async (url) => { opened.push(url); return openBrowser(url); }, ...extra });
  const target = (auth = {}, values = {}) => ({ auth: server.auth(auth), values, owner: "collection", collectionId: "c", environmentId: "e" });
  return { server, clock, oauth, opened, target };
}
const isFree = (port) => new Promise((resolve) => {
  const probe = net.createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
});
// One request with exactly these headers, the way another program could send it.
const visit = (url, headers = {}, method = "GET") => new Promise((resolve, reject) => {
  const { hostname, port, pathname, search } = new URL(url);
  http.request({ hostname, port, path: pathname + search, method, headers }, (res) => {
    let body = "";
    res.on("data", (chunk) => { body += chunk; }).on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on("error", reject).end();
});

test("a login uses the browser, PKCE and a state, and gives a token", async (t) => {
  const { server, oauth, opened, target } = await setup(t);
  assert.equal((await oauth.status(target())).state, "none");
  await oauth.obtain(target());
  const sent = new URL(opened[0]).searchParams;
  assert.equal(sent.get("response_type"), "code");
  assert.equal(sent.get("code_challenge_method"), "S256");
  assert.equal(sent.get("scope"), "read write");
  assert.ok(sent.get("state").length >= 43);
  assert.match(sent.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.ok(!opened[0].includes("secret"), "the client secret never goes to the browser");
  const [exchange] = server.requests("/token");
  assert.ok(exchange.form.code_verifier.length >= 43);
  assert.equal(exchange.form.client_secret, undefined);
  assert.match(exchange.headers.authorization, /^Basic /);
  const { state, expiresAt, canRefresh, ...shown } = await oauth.status(target());
  assert.deepEqual([state, canRefresh], ["ready", true]);
  assert.ok(expiresAt > Date.now());
  const { token, renewed } = await oauth.authorize(target());
  assert.equal(renewed, false);
  assert.ok(server.accessTokens.has(token.accessToken));
  assert.ok(!JSON.stringify(shown).includes(token.accessToken));
  assert.equal(await isFree(Number(new URL(sent.get("redirect_uri")).port)), true);
});

test("the query of the Auth URL stays, and variables are filled in", async (t) => {
  const { server, oauth, opened, target } = await setup(t);
  await oauth.obtain(target({ authUrl: "{{host}}/authorize?prompt=consent", tokenUrl: "{{host}}/token", password: "{{secret}}", audience: "https://api" }, { host: server.url, secret: server.client.secret }));
  const sent = new URL(opened[0]).searchParams;
  assert.deepEqual([sent.get("prompt"), sent.get("audience")], ["consent", "https://api"]);
});

test("the client can also log in with body fields, or without a secret", async (t) => {
  const { server, oauth, target } = await setup(t, { server: { client: { id: "public", secret: "" } } });
  await oauth.obtain(target());
  const [exchange] = server.requests("/token");
  assert.equal(exchange.headers.authorization, undefined);
  assert.equal(exchange.form.client_id, "public");
  const other = await setup(t);
  await other.oauth.obtain(other.target({ clientAuth: "body" }));
  const [{ form, headers }] = other.server.requests("/token");
  assert.deepEqual([form.client_id, form.client_secret, headers.authorization], [other.server.client.id, other.server.client.secret, undefined]);
});

test("a token is renewed a minute before it ends, once for all requests", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await oauth.obtain(target());
  const first = (await oauth.authorize(target())).token;
  clock.now += 3600_000 - 61_000;
  assert.equal((await oauth.authorize(target())).renewed, false);
  clock.now += 2_000;
  const results = await Promise.all([1, 2, 3].map(() => oauth.authorize(target())));
  assert.equal(new Set(results.map(({ token }) => token.accessToken)).size, 1);
  assert.notEqual(results[0].token.accessToken, first.accessToken);
  assert.equal(server.requests("/token").filter(({ form }) => form.grant_type === "refresh_token").length, 1);
  assert.equal(results[0].token.scope, "read write", "a renewal without a scope keeps the old one");
});

test("a refresh token stays when the server sends no new one", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await oauth.obtain(target());
  const [refresh] = server.refreshTokens;
  server.change.noRefresh = true;
  clock.now += 3600_000;
  const { token } = await oauth.authorize(target());
  assert.equal(token.refreshToken, refresh);
});

test("a failed renewal says why, and what to do", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await assert.rejects(oauth.authorize(target()), /토큰 받기/);
  await oauth.obtain(target());
  server.refreshTokens.clear();
  clock.now += 3600_000 - 30_000;
  assert.equal((await oauth.authorize(target())).renewed, false, "still good for half a minute");
  clock.now += 60_000;
  await assert.rejects(oauth.authorize(target()), /HTTP 400 · invalid_grant · The refresh token is over\..*다시 로그인/);
  const status = await oauth.status(target());
  assert.equal(status.state, "expired");
  assert.match(status.problem, /invalid_grant/);
  server.change.token = (_req, res) => res.writeHead(503).end("<h1>down</h1>");
  await assert.rejects(oauth.authorize(target()), /HTTP 503/);
});

test("an expired token without a refresh token asks for a new login", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  server.change.noRefresh = true;
  await oauth.obtain(target());
  clock.now += 3600_000;
  await assert.rejects(oauth.authorize(target()), (error) => {
    assert.ok(!require("node:util").inspect(error, { showHidden: true }).includes(server.client.secret), "Electron logs errors whole");
    return error.loginNeeded && /만료/.test(error.message);
  });
  await assert.rejects(oauth.refresh(target()), /refresh token/);
});

test("Client Credentials gets a token by itself and never keeps a refresh token", async (t) => {
  const { server, clock, oauth, opened, target } = await setup(t);
  const auth = { grantType: "client_credentials", authUrl: "" };
  const { token, renewed } = await oauth.authorize(target(auth));
  assert.deepEqual([renewed, token.refreshToken, opened.length], [true, "", 0]);
  assert.equal((await oauth.authorize(target(auth))).renewed, false);
  clock.now += 3600_000;
  assert.equal((await oauth.authorize(target(auth))).renewed, true);
  assert.deepEqual(server.requests("/token").map(({ form }) => form.grant_type), ["client_credentials", "client_credentials"]);
});

test("a token never goes to another server or client", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await oauth.obtain(target());
  clock.now += 3600_000;
  const before = server.requests("/token").length;
  for (const change of [{ tokenUrl: server.url + "/token?x=1" }, { clientId: "other" }, { authUrl: server.url + "/other" }])
    await assert.rejects(oauth.authorize(target(change)), /토큰이 없어요/);
  await assert.rejects(oauth.authorize({ ...target(), environmentId: "prod" }), /토큰이 없어요/);
  assert.equal(server.requests("/token").length, before);
});

test("a server that repeats the secret does not put it into the message", async (t) => {
  const { server, oauth, target } = await setup(t);
  server.change.token = (_req, res) => res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "invalid_client", error_description: "bad " + server.client.secret + "\n\u202e<b>" }));
  await assert.rejects(oauth.authorize(target({ grantType: "client_credentials" })), (error) => !error.message.includes(server.client.secret) && !/[\n\u202e]/.test(error.message) && /invalid_client/.test(error.message));
});

test("answers that hold no usable token are refused", async (t) => {
  const { server, oauth, target } = await setup(t);
  const answer = (value) => { server.change.token = (_req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value)); };
  const get = () => oauth.authorize(target({ grantType: "client_credentials" }));
  answer({}); await assert.rejects(get(), /access_token/);
  answer({ access_token: "abc", token_type: "mac" }); await assert.rejects(get(), /mac/);
  answer({ access_token: "a".repeat(40_000) }); await assert.rejects(get(), /길어서/);
  answer({ error: "slow_down" }); await assert.rejects(get(), /slow_down/);
  answer({ access_token: "abc" });
  assert.equal((await get()).token.expiresAt, 0, "no end given");
});

test("settings are checked before anything is opened", async (t) => {
  const { oauth, opened, target } = await setup(t);
  for (const [change, said] of [[{ authUrl: "" }, /Auth URL/], [{ tokenUrl: "" }, /Access Token URL/], [{ clientId: "" }, /Client ID/], [{ authUrl: "file:///etc/passwd" }, /https/],
    [{ authUrl: "javascript:alert(1)" }, /https/], [{ tokenUrl: "https://a:b@c.example/" }, /로그인 정보/], [{ callbackUrl: "https://example.com/cb" }, /이 컴퓨터/], [{ grantType: "password" }, /Grant Type/], [{ clientId: "{{nope}}" }, /nope/]]) {
    await assert.rejects(oauth.obtain(target(change)), said);
    assert.match((await oauth.status(target(change))).problem, said);
  }
  assert.equal(opened.length, 0);
});

test("a login can be stopped, refused or left alone, and the port closes", async (t) => {
  let url = "";
  const { server, oauth, target } = await setup(t, { loginMs: 150, openBrowser: async (value) => { url = value; } });
  const port = () => Number(new URL(new URL(url).searchParams.get("redirect_uri")).port);
  const left = oauth.obtain(target());
  await assert.rejects(left, /로그인하지 않아서/);
  assert.equal(await isFree(port()), true);
  url = "";
  const stopped = oauth.obtain(target());
  const said = assert.rejects(stopped, /취소/);
  while (!url) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok((await oauth.status(target())).waitingUntil > 0);
  assert.equal(await isFree(port()), false);
  assert.equal(oauth.cancel(), true);
  await said;
  assert.equal(await isFree(port()), true);
  assert.equal((await oauth.status(target())).problem, "", "stopping is not a problem");
  const denied = await setup(t);
  denied.server.change.deny = true;
  await assert.rejects(denied.oauth.obtain(denied.target()), /access_denied/);
  assert.equal(server.requests("/token").length + denied.server.requests("/token").length, 0);
});

test("a second login takes the place of the first", async (t) => {
  let first = true;
  const { oauth, target } = await setup(t, { openBrowser: async (url) => { if (first) first = false; else await openBrowser(url); } });
  const old = assert.rejects(oauth.obtain(target()), /취소/);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await oauth.obtain(target());
  await old;
  assert.equal((await oauth.status(target())).state, "ready");
});

test("only the right answer to this login is taken", async () => {
  const wait = await waitForCallback({ state: "right", timeoutMs: 5000 });
  const at = (query) => wait.redirectUri + query;
  assert.equal((await visit(at("?code=x&state=wrong"))).status, 400);
  assert.equal((await visit(at("?code=x"))).status, 400);
  assert.equal((await visit(at("?code=x&state=right&state=right"))).status, 400);
  assert.equal((await visit(at("?code=x&state=right"), { Host: "evil.example" })).status, 404);
  assert.equal((await visit(wait.redirectUri.replace("/callback", "/other") + "?code=x&state=right")).status, 404);
  assert.equal((await visit(at("?code=x&state=right"), {}, "POST")).status, 405);
  const good = await visit(at("?code=the-code&state=right"));
  assert.equal(good.status, 200);
  assert.ok(!good.body.includes("the-code"));
  assert.match(good.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(good.headers["referrer-policy"], "no-referrer");
  assert.equal(await wait.code, "the-code");
});

test("the callback is on this computer only, and a taken port says so", async (t) => {
  for (const bad of ["http://192.168.0.2/cb", "http://0.0.0.0/cb", "https://127.0.0.1/cb", "http://127.0.0.1.evil.example/", "http://u:p@127.0.0.1/", "http://127.0.0.1/?a=1", "myapp://cb"])
    assert.throws(() => callbackAddress(bad), /이 컴퓨터/, bad);
  assert.equal(callbackAddress("").port, 0);
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, "127.0.0.1", resolve));
  t.after(() => taken.close());
  await assert.rejects(waitForCallback({ callbackUrl: `http://127.0.0.1:${taken.address().port}/cb`, state: "s", timeoutMs: 100 }), /다른 프로그램/);
  const local = await waitForCallback({ callbackUrl: "http://localhost/cb", state: "s", timeoutMs: 1000 });
  assert.match(local.redirectUri, /^http:\/\/localhost:\d+\/cb$/);
  local.close(Error("done"));
  await assert.rejects(local.code, /done/);
});

test("the Callback URL goes out the way it was typed", async (t) => {
  const port = await new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const { server, oauth, target } = await setup(t);
  for (const callbackUrl of [`http://127.0.0.1:${port}`, `http://127.0.0.1:${port}/`, `http://127.0.0.1:${port}/Call%20back/x`]) {
    await oauth.obtain(target({ callbackUrl }));
    assert.equal(server.requests("/authorize").at(-1).query.redirect_uri, callbackUrl);
    assert.equal(server.requests("/token").at(-1).form.redirect_uri, callbackUrl);
  }
  await oauth.obtain(target({ callbackUrl: "http://LocalHost" }));
  assert.match(server.requests("/authorize").at(-1).query.redirect_uri, /^http:\/\/LocalHost:\d+$/, "a free port is put in, and nothing else");
});

test("port 80 in the Callback URL is port 80", async () => {
  const address = callbackAddress("http://127.0.0.1:80/callback");
  assert.equal(address.port, 80);
  assert.equal(address.redirectUri(80), "http://127.0.0.1:80/callback");
  assert.deepEqual(address.hosts(80), ["127.0.0.1", "127.0.0.1:80"], "a browser leaves :80 out");
  assert.deepEqual(address.hosts(8765), ["127.0.0.1:8765"]);
  // Taken or not allowed on most computers. Never another port without a word.
  const opened = await waitForCallback({ callbackUrl: "http://127.0.0.1:80/callback", state: "s", timeoutMs: 1000 }).catch((error) => error);
  if (opened instanceof Error) assert.match(opened.message, /80번 포트.*포트를 바꿔요/);
  else { assert.equal(opened.redirectUri, "http://127.0.0.1:80/callback"); opened.close(Error("done")); }
});

// The token server answers only after `release`.
function hold(server) {
  let release;
  server.change.wait = new Promise((resolve) => { release = () => { server.change.wait = null; resolve(); }; });
  return release;
}
const asked = async (server, count) => { while (server.requests("/token").length < count) await new Promise((resolve) => setTimeout(resolve, 5)); };

test("a token that comes after the login was stopped is not kept", async (t) => {
  const { server, oauth, target } = await setup(t);
  const release = hold(server);
  const said = assert.rejects(oauth.obtain(target()), /취소/);
  await asked(server, 1);
  assert.ok((await oauth.status(target())).waitingUntil > 0);
  oauth.cancel();
  await said;
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { state, problem } = await oauth.status(target());
  assert.deepEqual([state, problem], ["none", ""]);
});

test("a token that comes after it was deleted is not kept", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await oauth.obtain(target());
  clock.now += 3600 * 1000;
  const release = hold(server), sending = oauth.authorize(target());
  await asked(server, 2);
  await oauth.clear(target());
  release();
  const { token } = await sending;
  assert.ok(server.accessTokens.has(token.accessToken), "the request that waited for it still goes out");
  assert.equal((await oauth.status(target())).state, "none");
  assert.ok(oauth.secrets("c").includes(token.accessToken), "and it stays hidden");
  // The same for Client Credentials, where there may be no token before.
  const auth = { grantType: "client_credentials" }, again = hold(server), first = oauth.authorize(target(auth));
  await asked(server, 3);
  await oauth.clear(target(auth));
  again();
  await first;
  assert.equal((await oauth.status(target(auth))).state, "none");
  assert.equal((await oauth.authorize(target(auth))).renewed, true);
  assert.equal((await oauth.status(target(auth))).state, "ready");
});

test("a renewal that ends late does not replace a newer login", async (t) => {
  const { server, clock, oauth, target } = await setup(t);
  await oauth.obtain(target());
  clock.now += 3600 * 1000;
  const release = hold(server), sending = oauth.authorize(target());
  await asked(server, 2);
  server.change.wait = null; // The login after it is quicker.
  await oauth.obtain(target());
  const { token } = await oauth.authorize(target());
  release();
  assert.equal((await sending).token.accessToken, token.accessToken, "the waiting request uses the newer one");
  assert.equal((await oauth.authorize(target())).token.accessToken, token.accessToken);
  // Many servers end the old refresh token at a new login, so the late answer is a no.
  clock.now += 3600 * 1000;
  const late = hold(server), waiting = oauth.authorize(target());
  await asked(server, 4);
  server.change.wait = null;
  server.refreshTokens.clear();
  await oauth.obtain(target());
  late();
  assert.ok((await waiting).token.expiresAt > clock.now);
  assert.equal((await oauth.status(target())).problem, "");
});

test("a login can still be stopped after its settings were changed", async (t) => {
  let url = "";
  const { oauth, target } = await setup(t, { openBrowser: async (value) => { url = value; } });
  const said = assert.rejects(oauth.obtain(target()), /취소/);
  while (!url) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await oauth.status(target())).waitingOther, false);
  for (const change of [{ scope: "other" }, { clientId: "" }]) {
    const status = await oauth.status(target(change));
    assert.ok(status.waitingUntil > 0, JSON.stringify(change));
    assert.equal(status.waitingOther, true);
  }
  assert.equal((await oauth.status({ ...target(), owner: "request:x" })).waitingUntil, 0, "the login of another request");
  oauth.cancel();
  await said;
  assert.equal((await oauth.status(target({ scope: "other" }))).waitingUntil, 0);
});

test("replaced tokens stay hidden, but only the latest of them", async (t) => {
  const { server, oauth, target } = await setup(t);
  await oauth.obtain(target());
  const [first] = server.accessTokens;
  await oauth.refresh(target());
  assert.ok(oauth.secrets("c").includes(first));
  assert.ok(!oauth.secrets("other").includes(first));
  let count = 0;
  server.change.token = (req, res) => res.writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ access_token: `long-${count += 1}-`.padEnd(8000, "x"), refresh_token: "refresh-" + count, expires_in: 300 }));
  for (let i = 0; i < 140; i += 1) await oauth.refresh(target());
  const secrets = oauth.secrets();
  assert.ok(secrets.join("").length < 100 * 1024, String(secrets.join("").length));
  assert.ok(!secrets.includes(first));
  for (const name of ["long-140-", "long-139-", "long-134-"]) assert.ok(secrets.some((value) => value.startsWith(name)), name);
});

test("tokens of deleted requests, folders and environments are forgotten", async (t) => {
  const { oauth, target } = await setup(t);
  const collection = { id: "c", requests: [{ id: "r" }, { id: "gone" }], folders: [{ path: "in" }], environments: [{ id: "e" }] };
  const places = [["c", "e", "collection"], ["c", "e", "request:r"], ["c", "e", "folder:in"], ["c", "default", "collection"]];
  const deleted = [["c", "e", "request:gone"], ["c", "e", "folder:old"], ["c", "other", "collection"], ["x", "e", "collection"]];
  const place = ([collectionId, environmentId, owner]) => ({ ...target({ grantType: "client_credentials" }), collectionId, environmentId, owner });
  for (const item of [...places, ...deleted]) await oauth.obtain(place(item));
  const after = [{ ...collection, requests: [{ id: "r" }] }];
  await oauth.forget((token) => !hasAuthOwner(after, token));
  for (const item of places) assert.equal((await oauth.status(place(item))).state, "ready", item.join());
  for (const item of deleted) assert.equal((await oauth.status(place(item))).state, "none", item.join());
});

test("saving does not take away why a login failed", async (t) => {
  let changes = 0;
  const { server, oauth, target } = await setup(t, { onChange: () => { changes += 1; } });
  server.change.deny = true;
  await assert.rejects(oauth.obtain(target()), /access_denied/);
  changes = 0;
  await oauth.forget(({ owner }) => owner === "request:gone");
  assert.match((await oauth.status(target())).problem, /access_denied/);
  assert.equal(changes, 0, "and the screen has nothing to draw");
  await oauth.clear(target());
  assert.equal((await oauth.status(target())).problem, "");
  assert.equal(changes, 1);
});

test("an end that no calendar has is no problem", async (t) => {
  const { server, oauth, target } = await setup(t);
  for (const expiresIn of [1e15, Number.MAX_VALUE, "99999999999999999999"]) {
    server.change.expiresIn = expiresIn;
    await oauth.obtain(target());
    const { state, expiresAt } = await oauth.status(target());
    assert.equal(state, "ready");
    assert.ok(new Date(expiresAt).toISOString() > "2030");
  }
});

test("tokens stay in their own encrypted file, and leave it when they are deleted", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "oauth-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "oauth-tokens.enc");
  const { server, target } = await setup(t);
  const open = () => createOAuth({ store: new TokenStore(file, codec), openBrowser });
  const first = open();
  await first.obtain(target());
  const [access] = server.accessTokens;
  assert.ok(!fs.readFileSync(file).includes(access));
  const second = open();
  assert.equal((await second.authorize(target())).token.accessToken, access);
  assert.deepEqual(second.secrets("c").includes(access), true);
  assert.deepEqual(second.secrets("other"), []);
  await second.clear(target());
  assert.equal((await open().status(target())).state, "none");
  await second.obtain(target());
  await second.forget(({ collectionId }) => collectionId === "c");
  assert.equal((await open().status(target())).state, "none");
  fs.writeFileSync(file, "broken");
  const error = console.error; console.error = () => {};
  try { assert.equal((await open().status(target())).state, "none"); } finally { console.error = error; }
});

test("a password never turns into a client secret, or back", () => {
  const basic = { type: "basic", username: "a", password: "basic-pw" };
  assert.deepEqual(switchAuth(basic, "oauth2"), { type: "oauth2", username: "a", grantType: "authorization_code" });
  const oauth = { type: "oauth2", grantType: "client_credentials", clientId: "id", password: "client-pw" };
  assert.deepEqual(switchAuth(oauth, "basic"), { type: "basic" });
  assert.deepEqual(switchAuth(switchAuth(oauth, "bearer"), "oauth2"), oauth);
  assert.equal(mergeAuth(mergeAuth(basic, { grantType: "client_credentials" }), { type: "oauth2" }).password, undefined);
});
