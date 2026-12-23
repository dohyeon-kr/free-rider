const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { openApp } = require("./mcp-app-fixture.cjs");
const { LanguagePreference } = require("../src/modules/language.cjs");
const { createMcpControl } = require("../src/modules/mcp/control.cjs");
const { DEFAULT_ENABLED, McpPreference } = require("../src/modules/mcp/preference.cjs");
const { createApprovals } = require("../src/modules/mcp/approvals.cjs");
const { createLocalMcpHttpServer } = require("../src/modules/mcp/server.cjs");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-control-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const rpc = { handle: async () => ({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "free-rider" } } }) };
function control(dir, port = 0) {
  const server = createLocalMcpHttpServer(rpc, { port });
  return { server, control: createMcpControl({ server, preference: new McpPreference(dir) }) };
}
async function occupy(t, handler) {
  const other = http.createServer(handler);
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  t.after(() => { other.closeAllConnections(); other.close(); });
  return other.address().port;
}

test("MCP is on for a new install and for people who update, with one note", async (t) => {
  assert.equal(DEFAULT_ENABLED, true);
  for (const before of [null, '{"language":"ko"}']) {
    const dir = folder(t);
    if (before) fs.writeFileSync(path.join(dir, "preferences.json"), before);
    const first = control(dir);
    const state = await first.control.launch();
    assert.equal(state.running, true);
    assert.equal(state.notice, true);
    assert.equal(first.control.noticeSeen().notice, false);
    await first.server.stop();

    const second = control(dir);
    assert.deepEqual([(await second.control.launch()).running, second.control.state().notice], [true, false]);
    await second.server.stop();
  }
});

test("settings that cannot be read leave MCP off, and are kept", async (t) => {
  for (const broken of ["not json", "", "[]", "null", '{"mcp":3}', '{"mcp":{"enabled":"no"}}', '{"mcp":{"enabled":null}}', Buffer.from([0, 255, 0])]) {
    const dir = folder(t), file = path.join(dir, "preferences.json");
    fs.writeFileSync(file, broken);
    const first = control(dir), state = await first.control.launch();
    assert.deepEqual([state.enabled, state.running, state.notice], [false, false, false], String(broken));
    // Saving the language, as every start does, must not turn it on again.
    new LanguagePreference(dir).save("en");
    const next = control(dir), again = await next.control.launch();
    assert.deepEqual([again.enabled, again.running], [false, false], String(broken) + " after the language");
    if (!String(broken).startsWith("{")) {
      assert.equal(again.unreadable, true);
      assert.deepEqual(fs.readFileSync(file + ".unreadable"), Buffer.from(broken));
    }
    const on = await next.control.toggle(true);
    assert.deepEqual([on.enabled, on.running, on.unreadable], [true, true, false]);
    await next.server.stop();
  }
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, "preferences.json")); // Something is there, but it cannot be read.
  assert.equal((await control(dir).control.launch()).running, false);
});

test("once turned off it stays off, also after updates and language changes, until it is turned on", async (t) => {
  const dir = folder(t);
  const first = control(dir);
  await first.control.launch();
  const off = await first.control.toggle(false);
  assert.deepEqual([off.enabled, off.running, off.notice], [false, false, false]);

  // Both this version and 0.40.0 rewrite the file when the language changes.
  new LanguagePreference(dir).save("en");
  for (let update = 0; update < 3; update += 1) {
    const next = control(dir);
    const state = await next.control.launch();
    assert.deepEqual([state.enabled, state.running, state.notice], [false, false, false]);
  }
  const again = control(dir);
  assert.equal((await again.control.toggle(true)).running, true);
  await again.server.stop();
  const last = control(dir);
  assert.equal((await last.control.launch()).running, true);
  await last.server.stop();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "preferences.json"), "utf8")).language, "en");
});

test("a port in use is explained and never throws, and it is tried again at the next start", async (t) => {
  const dir = folder(t);
  const port = await occupy(t, (_request, response) => response.end("hello"));
  const { control: blocked } = control(dir, port);
  const state = await blocked.launch();
  assert.deepEqual([state.enabled, state.running], [true, false]);
  assert.match(state.problem, new RegExp(`${port}번 포트를 다른 프로그램이 쓰고 있어요`));
  assert.equal(new McpPreference(dir).enabled, true);
});

test("another Free Rider on the port is named", async (t) => {
  const dir = folder(t);
  const first = control(dir);
  const { port } = await first.control.launch();
  const second = control(dir, port);
  assert.match((await second.control.launch()).problem, /다른 Free Rider가 MCP를 쓰고 있어요/);
  await first.server.stop();
  const retried = await second.control.toggle(true);
  assert.deepEqual([retried.running, retried.problem], [true, ""]);
  await second.server.stop();
});

test("a settings file that cannot be written does not stop the app from starting MCP", async (t) => {
  const dir = path.join(folder(t), "file");
  fs.writeFileSync(dir, "a file where a folder should be");
  const { control: mcp, server } = control(dir);
  assert.equal((await mcp.launch()).running, true);
  await server.stop();
});

test("where secrets may go is remembered without writing the address down", (t) => {
  const dir = folder(t);
  const preference = new McpPreference(dir);
  assert.equal(preference.allowed("shop", "https://api.example.com"), false);
  preference.allow("shop", "https://api.example.com");
  assert.equal(new McpPreference(dir).allowed("shop", "https://api.example.com"), true);
  assert.equal(preference.allowed("other", "https://api.example.com"), false);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "preferences.json"), "utf8"), /example/);
});

// ---- Asking the person ----

function approvals(options = {}) {
  const shown = [];
  const asking = createApprovals({ show: (request) => { if (request) shown.push(request); }, waitMs: 40, ...options });
  return { asking, shown };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a change can be allowed until the app closes, one kind at a time", async () => {
  const { asking, shown } = approvals();
  const first = asking.ask({ kind: "request", title: "a" });
  await turn();
  assert.equal(shown[0].remember, true);
  asking.answer(shown[0].id, true, true);
  assert.equal(await first, "allowed");
  assert.equal(await asking.ask({ kind: "request", title: "b" }), "session");
  assert.equal(shown.length, 1);

  const other = asking.ask({ kind: "course", title: "c" });
  await turn();
  assert.equal(shown.length, 2);
  asking.answer(shown[1].id, false);
  await assert.rejects(other, /refused/);
  asking.forget();
  assert.deepEqual(asking.remembered(), []);
});

test("deleting, committing, scripts and new addresses are asked every time, whatever the page answers", async () => {
  const { asking, shown } = approvals();
  for (const kind of ["delete", "commit", "script", "address", "moved"])
    for (let count = 0; count < 2; count += 1) {
      const waiting = asking.ask({ kind, title: kind });
      await turn();
      assert.equal(shown.at(-1).remember, false);
      asking.answer(shown.at(-1).id, true, true);
      assert.equal(await waiting, "allowed");
    }
  assert.equal(shown.length, 10);
  // A change that also does one of these is not allowed for good either.
  const mixed = asking.ask({ kind: "environment", also: ["address"], title: "x" });
  await turn();
  assert.equal(shown.at(-1).remember, false);
  asking.answer(shown.at(-1).id, true, true);
  await mixed;
  assert.deepEqual(asking.remembered(), []);
});

test("no answer counts as no, and the agent hears what to tell the user", async () => {
  const { asking, shown } = approvals();
  const since = Date.now() - 1;
  const waiting = [asking.ask({ kind: "delete", title: "a", since }), asking.ask({ kind: "delete", title: "b", since })];
  await assert.rejects(waiting[0], /nobody answered in time.*앱에서 허용이 필요해요/);
  await assert.rejects(waiting[1], (error) => error.approval === "timeout");
  assert.equal(shown.length, 1, "a call that was already waiting does not wait a second time");
  assert.equal(asking.answer(shown[0].id, true), false, "a late answer changes nothing");
  assert.equal(asking.current(), null);
});

test("an unknown kind, a wrong id and a missing window never allow anything", async () => {
  const { asking, shown } = approvals();
  assert.throws(() => asking.ask({ kind: "anything", title: "x" }), /Unknown approval kind/);
  const waiting = asking.ask({ kind: "delete", title: "a" });
  await turn();
  assert.equal(asking.answer("other", true), false);
  asking.answer(shown[0].id, "yes");
  await assert.rejects(waiting, /refused/);
  const { asking: noWindow } = approvals({ show() { throw Error("No window"); } });
  await assert.rejects(noWindow.ask({ kind: "delete", title: "a" }), (error) => error.approval === "timeout");
});

test("what the person saved while a question was open is never written over", async (t) => {
  let app, person = () => {};
  app = await openApp(t, { baseUrl: "http://127.0.0.1:9", answer: () => { person(); return true; } });
  const edits = [
    ["set_collection_interceptors", { after: "// by the agent" }, (col) => { col.interceptors.before = "// by hand"; }, (col) => col.interceptors.before],
    ["set_environment", { environmentId: "local", variables: [{ name: "baseUrl", value: "http://127.0.0.1:10" }] }, (col) => { col.headers = [{ key: "By", value: "// by hand", enabled: true }]; }, (col) => col.headers[0].value],
    ["delete_item", { type: "request", id: "orders" }, (col) => { col.requests.find(({ id }) => id === "orders").description = "// by hand"; }, (col) => col.requests.find(({ id }) => id === "orders").description],
  ];
  for (const [tool, args, edit, read] of edits) {
    person = () => { const next = app.saved; edit(next.collections[0]); app.saved = next; };
    const { failed, text } = await app.raw(tool, { collectionId: "shop", ...args });
    assert.equal(failed, true, tool);
    assert.match(text, /changed in the app in the meantime/, tool);
    assert.equal(read(app.collection()), "// by hand", tool);
  }
});

test("turning MCP off answers a call that is waiting, and nothing gets in afterwards", async (t) => {
  const app = await openApp(t, { baseUrl: "http://127.0.0.1:9", answer: () => undefined });
  const waiting = app.raw("delete_item", { collectionId: "shop", type: "request", id: "orders" });
  for (let count = 0; count < 200 && !app.asked.length; count += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(app.asked.length, 1);
  const from = Date.now();
  await app.mcp.stop();
  assert.match((await waiting).text, /refused this/);
  assert.ok(Date.now() - from < 1000);
  await assert.rejects(app.raw("list_collections"));
  assert.ok(app.collection().requests.some(({ id }) => id === "orders"));
});
