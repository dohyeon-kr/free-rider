// An AI tool can only use a secret, never work out what it is piece by piece.
const test = require("node:test");
const assert = require("node:assert/strict");
const { MOCK_PORT, SECRETS, openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");
const { createMasker } = require("../src/modules/mcp/redact.cjs");

const shop = { collectionId: "shop" };
function plain(baseUrl, requests = [request("ping"), request("login", { method: "POST" })]) {
  const state = workspace(baseUrl);
  Object.assign(state.collections[0], { headers: [], folders: [], rides: [], authConfig: { type: "none" }, interceptors: { enabled: false, before: "", after: "" }, requests });
  return state;
}
const open = async (t, handler) => {
  const server = await openServer(t, handler);
  return Object.assign(await openApp(t, { baseUrl: server.url, state: plain(server.url), answer: () => false }), { server });
};

test("a token cannot be taken out letter by letter with extract", async (t) => {
  const app = await open(t);
  for (const path of ["$.accessToken[3]", "$.accessToken.3", "accessToken.3", '$["accessToken"]["3"]', "$.accessToken.length"]) {
    const sent = await app.call("send_request", { ...shop, requestId: "login", overrides: { extract: { q: path } } });
    assert.match(sent.scriptError, /찾을 수 없/, path);
    assert.deepEqual(sent.variables, []);
  }
});

test("taking a value out under another name does not show what its field hides", async (t) => {
  const app = await open(t, (req, res, body) => {
    res.setHeader("Content-Type", "application/json");
    res.end(req.url.startsWith("/login") ? '{"pin":4821,"otp":"9f2c","tokens":["ab12"],"count":7}' : JSON.stringify({ body }));
  });
  await app.call("send_request", { ...shop, requestId: "login", overrides: { extract: { a: "$.pin", b: "$.otp", c: "$.tokens[0]", n: "$.count" } } });
  const { text } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", body: "[{{a}}] [{{b}}] [{{c}}] [{{n}}]" } });
  const entry = await app.raw("get_network_entry", { id: app.history[0].id });
  for (const shown of [text, entry.text]) {
    for (const value of ["4821", "9f2c", "ab12"]) assert.equal(shown.includes(value), false, value);
    assert.ok(shown.includes("[7]"), "an ordinary value stays readable");
  }
});

test("a guess kept as a variable does not tell whether a secret begins or ends with it", async (t) => {
  const app = await open(t);
  const read = async () => {
    const { text } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", body: "<xx{{API_KEY}}yy>" } });
    const entry = await app.raw("get_network_entry", { id: app.history[0].id });
    const seen = [text, entry.text].map((shown) => /<[^>]*>/.exec(shown)[0]);
    const listed = await app.raw("list_network_history", { search: "nv-key" });
    assert.equal(listed.text, "[]");
    return seen;
  };
  const before = await read();
  for (const seen of before) assert.equal(seen, "<xx{{API_KEY}}yy>");
  // One right and one wrong guess for the first letter, and for the last.
  await app.call("set_environment", { ...shop, name: "Guesses", variables: [
    { name: "g1_token", value: "xxe" }, { name: "g2_token", value: "xxf" }, { name: "g3_token", value: "2yy" }, { name: "g4_token", value: "3yy" },
    { name: "long_guess", value: "xxenv-ke" }, { name: "whole_and_more", value: "xxenv-key-81f3c2y" }] });
  assert.deepEqual(await read(), before);
});

test("neither does a guess that comes back from a server or a Mock rule", async (t) => {
  const app = await open(t, (req, res, body) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ text: body, token: "own" })); });
  const show = async () => {
    const { text } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", bodyType: "text", body: "<xx{{API_KEY}}yy>" } });
    return [text, (await app.raw("get_network_entry", { id: app.history[0].id })).text].map((shown) => /<[^>]*>/.exec(shown)[0]);
  };
  const before = await show();
  for (const guess of ["xxe", "xxenv-", "xxf"])
    await app.call("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", bodyType: "text", body: guess, extract: { [`token_${guess}`]: "$.text" } } });
  assert.deepEqual(await show(), before);
  await app.call("set_mock_rule", { ...shop, rule: { method: "GET", path: "/guess", mode: "mock", status: 200, responseMode: "custom", contentType: "application/json", body: '{"a":"xxenv","b":"2yy"}' } });
  await app.call("start_mock_server", shop);
  await app.call("send_request", { ...shop, requestId: "ping", overrides: { url: `http://127.0.0.1:${MOCK_PORT}/guess`, extract: { m_token: "$.a", n_token: "$.b" } } });
  assert.deepEqual(app.runtime.captured().map(({ value }) => value).sort(), ["2yy", "xxe", "xxenv", "xxenv-", "xxf"]);
  assert.deepEqual(await show(), before);
});

test("two real secrets that overlap are hidden completely", () => {
  const mask = createMasker([{ value: "abcdef", label: "{{A}}" }, { value: "defghi", label: "{{B}}" }, { value: "xyz12345", label: "{{C}}" }, { value: "z123", label: "{{D}}" }]);
  assert.equal(mask("-abcdefghi-"), "-{{A}}-");
  assert.equal(mask("-xyz12345-xyz1234"), "-{{C}}-xy{{D}}4");
  assert.equal(mask("abcdefabcdef"), "{{A}}{{A}}");
  const typed = createMasker([{ value: "abcdef", label: "{{A}}" }, { value: "xxabc", label: "{{G}}", typed: true }]);
  assert.equal(typed("xxabcdef xxabc abcdef"), "xx{{A}} {{G}} {{A}}");
});

test("what an AI tool typed itself is still hidden from others", async (t) => {
  const app = await open(t);
  await app.call("set_environment", { ...shop, environmentId: "local", variables: [{ name: "NEW_TOKEN", value: "typed-by-agent-1" }] });
  const { text } = await app.raw("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", body: "{{NEW_TOKEN}} {{API_KEY}}" } });
  assert.equal(text.includes("typed-by-agent-1") || text.includes(SECRETS.API_KEY), false);
  assert.match(text, /\{\{NEW_TOKEN\}\} \{\{API_KEY\}\}/);
});

test("with more secret text than can be looked for, nothing is shown at all", async (t) => {
  const app = await open(t);
  const value = app.saved;
  for (let index = 0; index < 20; index += 1) value.collections[0].environments[0].values[`LONG_${index}`] = `${index}-` + "k3y ".repeat(20000);
  app.saved = value;
  const seen = app.server.seen.length;
  for (const [name, args] of [["list_requests", shop], ["send_request", { ...shop, requestId: "ping" }], ["set_request", { ...shop, name: "x" }]]) {
    const { failed, text } = await app.raw(name, args);
    assert.equal(failed, true, name);
    assert.match(text, /so much secret text/);
  }
  assert.equal(app.server.seen.length, seen, "and nothing is sent or saved");
  assert.equal(app.collection().requests.length, 2);
});
