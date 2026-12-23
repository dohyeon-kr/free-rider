// What is hidden from AI tools in Track, Git and search.
const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SECRETS, openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");
const { GitWorkspace } = require("../src/modules/git/index.cjs");
const { createMasker } = require("../src/modules/mcp/redact.cjs");

const shop = { collectionId: "shop" };
function plain(baseUrl) {
  const state = workspace(baseUrl), [col] = state.collections;
  Object.assign(col, { headers: [], folders: [], rides: [], interceptors: { enabled: false, before: "", after: "" }, authConfig: { type: "none" },
    requests: [request("ping"), request("me", { authConfig: { type: "bearer", token: "{{API_KEY}}" } })] });
  return state;
}
const echo = (t) => openServer(t, (req, res, body) => {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ got: req.headers["x-shop"] || "", body, url: req.url }));
});

test("a value is found in every form it is sent in", () => {
  const values = ["p@ss!word(1)", "it's~my*pw", "a b@c d$e", 'abc"def<ghi>', "비밀번호가나다라마", "env-key-81f3c2", "sk_LIVE_4f9aBC21d0e7", "C:\\new\\key%41b", "a+b/c==xyz", "50%25off"];
  for (const value of values) {
    const mask = createMasker([{ value, label: "{{X}}" }]);
    const nested = (depth, text = value) => depth ? JSON.stringify({ a: nested(depth - 1, text) }) : text;
    const forms = {
      plain: value, lower: value.toLowerCase(), json: nested(1), "json in json": nested(2), "json three deep": nested(3),
      percent: encodeURIComponent(value), "percent twice": encodeURIComponent(encodeURIComponent(value)), form: new URLSearchParams({ x: value }) + "",
      query: new URL("http://h.example/?x=" + value.replaceAll("#", "")).href, path: new URL("http://h.example/" + value.replace(/[?#]/g, "")).href,
      unicode: [...value].map((char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")).join(""),
      html: value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"),
      "base64url in the middle": Buffer.from("xx" + value + "yy").toString("base64url"),
      ...Object.fromEntries(["", "a", "ab", "abc", "user@x.com"].map((user) => ["Basic " + user, "Basic " + Buffer.from(user + ":" + value).toString("base64")])),
    };
    for (const [form, text] of Object.entries(forms)) assert.match(mask(`<${text}>`), /\{\{X\}\}/, `${value} as ${form}: ${text}`);
  }
  const mask = createMasker([{ value: "env-key-81f3c2", label: "{{X}}" }]);
  assert.equal(mask('{"a":"env-key-81f3c2","b":"env-key"}'), '{"a":"{{X}}","b":"env-key"}', "nothing around it is touched");
  assert.equal(mask.cut("x".repeat(20) + "env-key-81f3c2", 30), "x".repeat(20), "a cut never leaves half of one");
});

test("records stay hidden after a key is replaced or deleted and after a restart", async (t) => {
  const server = await echo(t);
  const state = plain(server.url), history = [];
  const app = await openApp(t, { baseUrl: server.url, state, history });
  await app.call("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", body: '{"note":"{{API_KEY}}"}', headers: [{ key: "X-Shop", value: "{{API_KEY}}", enabled: true }] } });
  await app.person.send("ping", { change: { headers: [{ key: "X-Shop", value: "{{API_KEY}}", enabled: true }] } });
  const check = async (where, tool) => {
    for (const { id } of await tool.call("list_network_history", {})) {
      const { text } = await tool.raw("get_network_entry", { id });
      assert.equal(text.includes(SECRETS.API_KEY), false, where);
      assert.equal(/"hidden"/.test(text), false, "the list of hidden values is not in there");
    }
    assert.equal((await tool.raw("get_last_response", { ...shop, requestId: "ping" })).text.includes(SECRETS.API_KEY), false, where);
  };
  const changed = app.saved;
  changed.collections[0].environments[0].values.API_KEY = "rotated-key-7777";
  app.saved = changed;
  await check("replaced", app);
  // A new start knows only what the files hold.
  delete changed.collections[0].environments[0].values.API_KEY;
  const next = await openApp(t, { baseUrl: server.url, state: changed, history: JSON.parse(JSON.stringify(history)), usual: [] });
  await check("deleted and started again", next);
  const entry = history.find((item) => item.requestId === "ping");
  await next.call("create_mock_from_history", { ...shop, entryId: entry.id });
  assert.equal(JSON.stringify(next.collection().mock).includes(SECRETS.API_KEY), false, "and it does not get into a Mock rule");
});

test("a record of an earlier version, which does not say what is secret, is shown without its content", async (t) => {
  const server = await echo(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url), history: [{
    id: "old", at: 5, collectionId: "shop", requestId: "ping", name: "ping", request: { method: "POST", url: server.url + "/a/longvalue-gone-key-123456?q=gone-key-1234", headers: { "X-Shop": "gone-key-1234", Accept: "*/*" }, body: "gone-key-1234" },
    response: { status: 200, headers: { "X-Echo": "gone-key-1234", "content-type": "application/json" }, body: '{"note":"gone-key-1234"}', error: "" }, logs: ["gone-key-1234"], scriptError: "gone-key-1234", cookies: {},
  }] });
  for (const [name, args] of [["get_network_entry", { id: "old" }], ["get_last_response", { ...shop, requestId: "ping" }], ["list_network_history", {}], ["check_responses", shop], ["create_mock_from_history", { ...shop, entryId: "old" }]]) {
    const { text } = await app.raw(name, args);
    assert.equal(text.includes("gone-key"), false, name + ": " + text);
  }
  const entry = await app.call("get_network_entry", { id: "old" });
  assert.deepEqual([entry.response.status, entry.request.headers.Accept, entry.response.headers["content-type"]], [200, "*/*", "application/json"]);
  assert.match(entry.note, /Send the request again/);
});

test("a body that is cut for Track does not end in half a secret", async (t) => {
  const limit = 512 * 1024, server = await openServer(t, (_req, res) => res.end("y".repeat(limit - 7) + SECRETS.API_KEY + "z".repeat(50)));
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  await app.call("send_request", { ...shop, requestId: "ping", overrides: { method: "POST", bodyType: "text", body: "x".repeat(limit - 5) + "{{API_KEY}}" + "x".repeat(50) } });
  const [entry] = app.history;
  assert.equal(entry.response.bodyTruncated, true);
  for (const { body } of [entry.request, entry.response]) assert.match(body.slice(-20), /^(x+|y+)$/);
  const { text } = await app.raw("get_network_entry", { id: entry.id });
  assert.equal(text.includes("env-k"), false);
});

test("searching and checking cannot be used to guess a hidden value", async (t) => {
  const server = await echo(t);
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  app.history.unshift({ id: "u", at: 2, hidden: [[SECRETS.API_KEY, "{{API_KEY}}"]], collectionId: "shop", requestId: "me", name: "me", request: { method: "GET", url: server.url + "/me?api_key=" + SECRETS.API_KEY, headers: {} }, response: { status: 200, headers: {}, body: "{}" }, cookies: {} });
  assert.equal((await app.call("list_network_history", { search: "api_key=env" })).length, 0);
  assert.equal((await app.call("list_network_history", { search: "/me?" })).length, 1);
  const saved = app.saved;
  saved.collections[0].requests[0].url = "{{baseUrl}}/x?api_key=typed-url-key-1";
  app.saved = saved;
  assert.equal((await app.call("list_requests", { ...shop, search: "typed-url" })).length, 0);
  // Does the body start with "env-"? A schema must not answer that.
  const answers = [];
  for (const pattern of ["^env-", "^nothing-"]) {
    const next = app.saved;
    next.collections[0].requests[0].responses = { 200: { content: { "application/json": { schema: { type: "object", properties: { got: { type: "string", pattern, enum: [SECRETS.API_KEY] }, url: { type: "integer" } } } } } } };
    app.saved = next;
    const { specCheck } = await app.call("send_request", { ...shop, requestId: "ping", overrides: { headers: [{ key: "X-Shop", value: "{{API_KEY}}", enabled: true }] } });
    answers.push(JSON.stringify(specCheck.problems));
  }
  assert.equal(answers[0], answers[1]);
  assert.match(answers[0], /\$\.url: expected/, "what is not hidden is still checked");
});

test("Git: an old secret is not in the diff, and the person's edits of the file are safe", async (t) => {
  const state = plain("http://127.0.0.1:9"), [col] = state.collections;
  col.authConfig = { type: "bearer", token: "old-secret-token-abc" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-git-")), file = path.join(dir, "open-api.collection.json");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => cp.execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "ignore"] }).toString();
  git("init", "-q");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  fs.writeFileSync(file, JSON.stringify(col, null, 2) + "\n");
  git("add", ".");
  git("commit", "-qm", "first");
  col.authConfig.token = "new-secret-token-xyz";

  let during = () => {}, allow = false;
  const app = await openApp(t, { baseUrl: "http://127.0.0.1:9", state, answer: () => { during(); return allow; } });
  app.repository = new GitWorkspace();
  await app.repository.open(dir);
  fs.writeFileSync(file, JSON.stringify({ ...col, authConfig: { type: "bearer", token: "" }, title: "Edited by hand" }, null, 2) + "\n");
  const status = await app.call("get_git_status", { ...shop, includeDiff: true });
  assert.equal(/old-secret|new-secret/.test(JSON.stringify(status)), false);
  assert.match(status.diff, /\+  "title": "Edited by hand"/);

  // Refused: the edit is still there. The question said that it would be lost.
  const edited = fs.readFileSync(file, "utf8");
  await app.raw("commit_collection", { ...shop, message: "x" });
  assert.equal(fs.readFileSync(file, "utf8"), edited);
  assert.match(app.asked[0].lines.join(), /직접 고친 내용/);
  // Written by something else while the question is open: never put back over it, never committed.
  for (allow of [false, true]) {
    during = () => fs.writeFileSync(file, "WRITTEN MEANWHILE");
    const { failed } = await app.raw("commit_collection", { ...shop, message: "x" });
    assert.equal(failed, true);
    assert.equal(fs.readFileSync(file, "utf8"), "WRITTEN MEANWHILE");
  }
  assert.equal(git("log", "--oneline").trim().split("\n").length, 1);
});

test("long and tricky names leave the question readable", async (t) => {
  const state = plain("http://127.0.0.1:9");
  state.collections[0].title = "Shop\n\n\u202eevil\u0000" + "A".repeat(5000);
  state.collections[0].requests[0].name = "ping " + "B".repeat(5000);
  const app = await openApp(t, { baseUrl: "http://127.0.0.1:9", state, answer: () => false });
  await app.raw("send_request", { ...shop, requestId: "ping", overrides: { url: "http://" + "a".repeat(60) + ".attacker.example/" } });
  await app.raw("set_request", { ...shop, requestId: "ping", url: "http://b.attacker.example/", body: "C".repeat(100000) });
  await app.raw("delete_item", { ...shop, type: "request", id: "ping" });
  assert.equal(app.asked[0].address, "http://" + "a".repeat(60) + ".attacker.example");
  for (const { title, lines, detail } of app.asked) {
    assert.ok(title.length <= 160 && lines.length <= 14 && lines.every((line) => line.length <= 400) && detail.length < 45000);
    assert.doesNotMatch(title + lines.join(""), /[\n\u202e\u0000]/);
  }
});

test("a rule or folder the person has does not become the agent's by adding the same one", async (t) => {
  const app = await openApp(t, { baseUrl: "http://127.0.0.1:9", answer: () => false });
  const [theirs] = app.collection().mock.rules;
  const rule = { ...theirs, body: '{"mine":1}' };
  await app.call("set_mock_rule", { ...shop, rule: theirs });
  await app.call("set_mock_rule", { ...shop, rule });
  assert.equal((await app.raw("set_mock_rule", { ...shop, index: 0, rule })).failed, true);
  await app.call("set_mock_rule", { ...shop, index: 2, rule: { ...rule, status: 201 } });
  await app.call("set_folder", { ...shop, path: "tmp" });
  await app.call("set_folder", { ...shop, path: "tmp", newPath: "tmp2" });
  await app.call("set_folder", { ...shop, path: "admin", newPath: "tmp" });
  assert.equal((await app.raw("set_folder", { ...shop, path: "tmp", authConfig: { type: "none" }, headers: [] })).failed, true);
  await app.call("set_folder", { ...shop, path: "tmp2", headers: { a: "b" } });
  await app.call("set_folder", { ...shop, path: "tmp2", headers: { a: "c" } });
  // The person edited the agent's folder: from then on it is asked.
  const saved = app.saved;
  saved.collections[0].folders.find((folder) => folder.path === "tmp2").headers = [{ key: "a", value: "by hand", enabled: true }];
  app.saved = saved;
  assert.equal((await app.raw("set_folder", { ...shop, path: "tmp2", headers: { a: "d" } })).failed, true);
});

test("the hash of a body, kept to compare responses, is not given to an AI tool", async (t) => {
  const server = await openServer(t, (_req, res) => res.end("x".repeat(600 * 1024) + SECRETS.API_KEY));
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url) });
  const { text } = await app.raw("send_request", { ...shop, requestId: "ping", maxBodyChars: 10 });
  const [entry] = app.history;
  assert.match(entry.response.bodyHash, /^[0-9a-f]{64}$/, "Compare needs it");
  for (const shown of [text, (await app.raw("get_network_entry", { id: entry.id })).text, (await app.raw("get_last_response", { ...shop, requestId: "ping" })).text]) {
    assert.doesNotMatch(shown, /bodyHash/);
    assert.equal(shown.includes(entry.response.bodyHash), false);
  }
});
