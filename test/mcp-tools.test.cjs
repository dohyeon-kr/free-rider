const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { GitWorkspace } = require("../src/modules/git/index.cjs");
const { normalize } = require("../src/ui/model.js");
const { MODERN_VERSION, toolDefinitions } = require("../src/modules/mcp/server.cjs");
const { MOCK_PORT, openApp, openServer } = require("./mcp-app-fixture.cjs");

const shop = { collectionId: "shop" };
async function open(t, options = {}) {
  const server = await openServer(t, options.handler);
  return { server, app: await openApp(t, { baseUrl: server.url, ...options }) };
}

test("every tool says what it does to the user's data, and old names are still there", () => {
  const tools = toolDefinitions();
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
  for (const { name, title, description, annotations, inputSchema } of tools) {
    assert.ok(title && description.length > 30 && description.length < 700, name);
    assert.equal(typeof annotations.readOnlyHint, "boolean", name);
    assert.equal(inputSchema.additionalProperties, false, name);
    if (/^(delete|commit)_/.test(name)) assert.equal(annotations.destructiveHint, true, name);
    if (/^(list|get|check|export|review)_/.test(name)) assert.equal(annotations.readOnlyHint, true, name);
  }
  // The 28 tools of 0.40.0.
  for (const name of "list_collections list_requests get_request set_request get_collection_interceptors set_collection_interceptors list_courses get_course set_course delete_course ride_course send_request get_mock_server list_mock_rules start_mock_server stop_mock_server select_mock_scenario set_mock_scenario delete_mock_scenario delete_mock_rule set_mock_rule list_network_history get_network_entry get_openapi_spec set_openapi_source unlink_openapi review_openapi apply_openapi_review".split(" "))
    assert.ok(tools.some((tool) => tool.name === name), name);
});

test("changes that arrive together are all kept", async (t) => {
  const { app } = await open(t);
  const names = Array.from({ length: 8 }, (_, index) => "New " + index);
  await Promise.all(names.map((name) => app.call("set_request", { ...shop, name })));
  assert.deepEqual(app.collection().requests.slice(3).map((item) => item.name).sort(), names);
  assert.equal(app.asked.length, 0, "making something new is not asked about");
});

test("requests that are sent together wait for each other instead of failing", async (t) => {
  const { app, server } = await open(t);
  const results = await Promise.all(Array.from({ length: 4 }, () => app.call("send_request", { ...shop, requestId: "orders" })));
  assert.deepEqual(results.map((item) => item.status), [200, 200, 200, 200]);
  assert.equal(server.seen.length, 4);
});

test("replacing the user's request is asked with what changes; the agent's own is not", async (t) => {
  let reply = false;
  const { app } = await open(t, { answer: () => reply });
  const change = { ...shop, requestId: "orders", url: "{{baseUrl}}/v2/orders" };
  assert.match((await app.raw("set_request", change)).text, /The user refused/);
  assert.equal(app.collection().requests[1].url, "{{baseUrl}}/orders");
  assert.match(app.asked[0].detail, /- \{\{baseUrl\}\}\/orders\n\+ \{\{baseUrl\}\}\/v2\/orders/);
  assert.equal(app.asked[0].client, "test-agent");

  await app.call("set_request", { ...shop, requestId: "orders", name: "Orders", group: "shop", description: "All" });
  assert.equal(app.asked.length, 1, "names and folders are not worth a question");

  reply = "session";
  await app.call("set_request", change);
  await app.call("set_request", { ...change, url: "{{baseUrl}}/v3/orders" });
  assert.equal(app.asked.length, 2);

  const mine = await app.call("set_request", { ...shop, name: "Mine", url: "{{baseUrl}}/a" });
  app.mcp.forget();
  await app.call("set_request", { ...shop, requestId: mine.id, url: "{{baseUrl}}/b" });
  assert.equal(app.asked.length, 2);
});

test("nobody at the app: the agent is told, nothing changes, and later calls still work", async (t) => {
  const { app } = await open(t, { answer: () => undefined });
  const waiting = app.raw("delete_item", { ...shop, type: "request", id: "orders" });
  while (!app.asked.length) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(app.mcp.state().approval.kind, "delete");
  assert.ok(app.asked[0].until - Date.now() < 55000, "answers before a client gives up after 60 seconds");
  // Turning MCP off ends the wait. The connection is closed with it.
  const [ended] = await Promise.allSettled([waiting, app.mcp.toggle(false)]);
  assert.equal(ended.status === "rejected" || ended.value.failed, true);
  assert.equal(app.collection().requests.length, 3);
  assert.equal((await app.mcp.toggle(true)).running, true);
});

test("a change can be undone, but not over something that changed later", async (t) => {
  const { app } = await open(t);
  const before = JSON.stringify(app.collection());
  await app.call("set_request", { ...shop, requestId: "orders", url: "{{baseUrl}}/x" });
  await app.call("delete_item", { ...shop, type: "request", id: "login" });
  const [deleted, changed] = app.mcp.state().activity;
  assert.deepEqual([deleted.tool, deleted.target, deleted.canUndo, changed.canUndo], ["delete_item", "login", true, true]);
  await assert.rejects(app.mcp.undo(changed.id), /나중에 바뀐 것부터/);

  // Saving in the app only fills in defaults; that must not block undo.
  const state = app.saved;
  state.collections.forEach(normalize);
  app.saved = state;
  await app.mcp.undo(deleted.id);
  await app.mcp.undo(changed.id);
  assert.equal(JSON.stringify(app.collection()), before);
  assert.deepEqual(app.mcp.state().activity.map((entry) => [entry.undone, entry.canUndo]), [[true, false], [true, false]]);

  app.dirty = true;
  await app.mcp.undo("x").then(() => assert.fail(), (error) => assert.match(error.message, /저장하지 않은 변경/));
});

test("if the user saves while a question is open, the agent's older copy is not written over it", async (t) => {
  const { app } = await open(t, { answer: () => {
    const state = app.saved;
    state.collections[0].requests[0].name = "Renamed by the user";
    app.saved = state;
    return true;
  } });
  const { failed, text } = await app.raw("set_request", { ...shop, requestId: "orders", url: "{{baseUrl}}/x" });
  assert.equal(failed, true);
  assert.match(text, /changed in the app in the meantime/);
  assert.equal(app.collection().requests[0].name, "Renamed by the user");
  assert.equal(app.collection().requests[1].url, "{{baseUrl}}/orders");
});

test("unsaved edits and mistyped arguments are explained", async (t) => {
  const { app } = await open(t);
  assert.match((await app.raw("set_request", { ...shop, requestId: "orders", header: [] })).text, /Unknown argument: header\. set_request takes .*headers/);
  assert.match((await app.raw("get_request", { ...shop, requestId: "nope" })).text, /Use list_requests/);
  assert.match((await app.raw("send_request", { ...shop, requestId: "orders", environmentId: "nope" })).text, /Use list_environments/);
  app.dirty = true;
  for (const [name, args] of [["set_collection", { title: "x" }], ["set_folder", { path: "a" }], ["set_environment", { name: "x" }], ["import_curl", { curl: "curl http://a.example" }], ["delete_item", { type: "collection" }]])
    assert.match((await app.raw(name, name === "set_collection" ? args : { ...shop, ...args })).text, /press Save all/, name);
});

test("a failed request can be read, fixed for one send, and then saved", async (t) => {
  const { app, server } = await open(t);
  const target = { ...shop, requestId: "fail" };
  await app.call("send_request", target);
  assert.equal(server.seen.at(-1).headers["content-type"], "application/json", "a JSON body says so, as in the app");
  assert.equal((await app.call("list_network_history", { failed: true }))[0].sentBy, "agent");
  const last = await app.call("get_last_response", target);
  assert.equal(last.status, 422);
  assert.match(last.body, /quantity must be a number/);
  assert.equal(last.specCheck.result, "no_spec");

  const tried = await app.call("send_request", { ...target, overrides: { url: "{{baseUrl}}/orders", body: '{"quantity":1}' } });
  assert.equal(tried.status, 200);
  assert.match(tried.note, /did not change/);
  assert.match(app.collection().requests[2].body, /API_KEY/);
});

test("usedVariables says why a request cannot be sent", async (t) => {
  const { app } = await open(t);
  const { id } = await app.call("set_request", { ...shop, name: "x", url: "{{baseUrl}}/{{id}}/{{nope}}", query: [{ key: "id", value: "", enabled: true }], body: "{{DB_PASSWORD}} {{accessToken}}" });
  const sources = async () => Object.fromEntries((await app.call("get_request", { ...shop, requestId: id })).usedVariables.map(({ name, source }) => [name, source]));
  assert.deepEqual(await sources(), { baseUrl: "environment", id: "empty path parameter", nope: "missing", DB_PASSWORD: "switched off in the environment", accessToken: "missing" });
  await app.call("send_request", { ...shop, requestId: "login" });
  assert.equal((await sources()).accessToken, "captured from a response");
});

test("responses are compared with the spec, and a long body is read in parts", async (t) => {
  const { app } = await open(t);
  await app.call("send_request", { ...shop, requestId: "orders" });
  const report = await app.call("check_responses", shop);
  assert.deepEqual([report.matched, report.mismatched, report.notChecked.length], [0, 1, 2]);
  assert.match(report.results[0].problems[0], /id/);

  const all = await app.call("get_last_response", { ...shop, requestId: "orders", maxBodyChars: 100000 });
  const first = await app.call("get_last_response", { ...shop, requestId: "orders", maxBodyChars: 50 });
  const rest = await app.call("get_last_response", { ...shop, requestId: "orders", maxBodyChars: 100000, bodyOffset: 50 });
  assert.match(first.bodyCut, /0-50 of/);
  assert.equal(first.body + rest.body, all.body);
});

test("a Ride reports every step with its variables, logs, body and spec check", async (t) => {
  const { app } = await open(t);
  const ride = await app.call("ride_course", { ...shop, courseId: "ride" });
  assert.deepEqual([ride.state, ride.completed, ride.failed], ["passed", 2, 0]);
  const [login, orders] = ride.steps;
  assert.deepEqual(login.savedVariables, ["accessToken"]);
  assert.match(login.body, /accessToken/);
  assert.equal(orders.specCheck.result, "mismatch");
  assert.deepEqual(orders.logs, ["key {{API_KEY}}"]);
  assert.equal((await app.call("get_network_entry", { id: orders.entryId })).requestId, "orders");
});

test("a Course that uses the Mock server really goes through it", async (t) => {
  const { app, server } = await open(t);
  const { id: courseId } = await app.call("set_course", { ...shop, name: "Mocked", requestIds: ["orders"], useMockProxy: true });
  assert.match((await app.raw("ride_course", { ...shop, courseId })).text, /start_mock_server/);
  await app.call("start_mock_server", shop);
  const ride = await app.call("ride_course", { ...shop, courseId });
  assert.equal(server.seen.length, 0, "the Mock rule answered");
  assert.match(ride.steps[0].url, new RegExp(`^http://127\\.0\\.0\\.1:${MOCK_PORT}/orders`));
  assert.equal(app.collection().rides[1].useMockProxy, true);
});

test("collections, folders and environments can be built from nothing", async (t) => {
  const { app, server } = await open(t, { usual: [] });
  const col = await app.call("set_collection", { title: "Blog", baseUrl: "http://localhost:4100/", headers: { Accept: "application/json" } });
  const id = { collectionId: col.id };
  await app.call("set_folder", { ...id, path: "posts", vars: { size: "10" } });
  const post = await app.call("import_curl", { ...id, group: "posts", curl: `curl -X POST ${server.url}/posts -H 'Authorization: Bearer abcdef123456' -d '{"a":1}'` });
  assert.equal(post.method, "POST");
  assert.match(post.warning, /1 secret value/);
  await app.call("set_folder", { ...id, path: "posts", newPath: "blog/posts" });
  assert.equal(app.collection(col.id).requests[0].group, "blog/posts");
  assert.match((await app.raw("set_folder", { ...id, path: "blog", newPath: "blog/posts/x" })).text, /cannot move into itself/);

  const env = await app.call("set_environment", { ...id, name: "Stage", select: true, variables: [{ name: "baseUrl", value: "https://stage.example" }, { name: "TOKEN", value: "", enabled: false }] });
  assert.equal(env.selected, true);
  const off = app.collection(col.id).environments[1];
  assert.deepEqual([off.values, off.disabled], [{ baseUrl: "https://stage.example", TOKEN: "" }, ["TOKEN"]]);
  assert.equal(app.asked.length, 0);
  assert.equal((await app.call("get_collection", id)).folders.some((folder) => folder.path === "blog/posts" && folder.vars[0].value === "10"), true);

  await app.call("delete_item", { ...id, type: "environment", id: env.id });
  await app.call("delete_item", { ...id, type: "folder", id: "blog/posts" });
  assert.equal(app.collection(col.id).requests[0].group, "blog");
  await app.call("delete_item", { ...id, type: "collection" });
  assert.equal(app.collection(col.id), undefined);
  assert.equal(app.asked.filter(({ kind }) => kind === "delete").length, 3);
});

test("an existing environment value is replaced only after asking, and .env files are left alone", async (t) => {
  const { app } = await open(t, { answer: () => false });
  const target = { ...shop, environmentId: "local" };
  assert.equal((await app.raw("set_environment", { ...target, variables: [{ name: "API_KEY", value: "x" }] })).failed, true);
  assert.match(app.asked[0].lines.join(), /API_KEY/);
  await app.call("set_environment", { ...target, variables: [{ name: "NEW", value: "1" }, { name: "DB_PASSWORD", enabled: true }] });
  assert.equal(app.collection().environments[0].disabled, undefined);
  const state = app.saved;
  state.collections[0].environments[0].file = { path: "/x/.env" };
  app.saved = state;
  assert.match((await app.raw("set_environment", { ...target, variables: [{ name: "NEW", value: "2" }] })).text, /linked to a \.env file/);
});

test("an OpenAPI document fills a new collection, and removing requests is asked", async (t) => {
  let reply = true;
  const { app } = await open(t, { answer: () => reply });
  const { id: collectionId } = await app.call("set_collection", { title: "Notes" });
  const document = (paths) => JSON.stringify({ openapi: "3.0.3", info: { title: "From spec", version: "1" }, servers: [{ url: "http://localhost:4200" }], paths });
  const get = (summary) => ({ get: { summary, tags: ["Notes"], responses: { 200: { description: "OK" } } } });
  const apply = async (paths) => app.raw("apply_openapi_review", { selectedIds: ["*"], reviewId: (await app.call("review_openapi", { collectionId, document: document(paths) })).reviewId });

  const added = JSON.parse((await apply({ "/notes": get("List"), "/tags": get("Tags") })).text);
  assert.deepEqual([added.applied.added, added.suggestedBaseUrl, added.requests.length], [2, "http://localhost:4200", 2]);
  assert.equal(app.collection(collectionId).title, "Notes", "the name the agent chose stays");
  assert.equal(app.asked.length, 0);
  await app.call("set_course", { collectionId, name: "All", requestIds: added.requests.map((item) => item.id) });

  reply = false;
  assert.equal((await apply({ "/notes": get("List") })).failed, true);
  assert.equal(app.asked[0].kind, "delete");
  reply = true;
  assert.equal((await apply({ "/notes": get("List") })).failed, false);
  const saved = app.collection(collectionId);
  assert.equal(saved.rides[0].steps.length, 1, "no step is left without its request");
  assert.equal(saved.syncUndo.rides[0].steps.length, 2);
  assert.match((await app.raw("review_openapi", { collectionId, document: "{" })).text, /./);
});

test("a request from a spec that asks for auth says that it sends {{token}}, and a login can fill it", async (t) => {
  const { server, app } = await open(t);
  const { id: collectionId } = await app.call("set_collection", { title: "Shop from code", baseUrl: server.url });
  const responses = { 200: { description: "OK" } };
  const document = JSON.stringify({ openapi: "3.0.3", info: { title: "Shop", version: "1" }, paths: {
    "/login": { post: { summary: "Log in", responses } },
    "/orders": { get: { summary: "Orders", security: [{ bearer: [] }], responses } },
  } });
  await app.call("apply_openapi_review", { selectedIds: ["*"], reviewId: (await app.call("review_openapi", { collectionId, document })).reviewId });
  const orders = await app.call("get_request", { collectionId, requestId: "GET /orders" });
  assert.deepEqual(orders.authConfig, { type: "bearer", token: "{{token}}" });
  assert.deepEqual(orders.usedVariables.find(({ name }) => name === "token"), { name: "token", source: "missing" });
  await app.call("set_request", { collectionId, requestId: "POST /login", extract: { token: "$.accessToken" } });
  const { id: courseId } = await app.call("set_course", { collectionId, name: "Log in first", requestIds: ["POST /login", "GET /orders"], stopOnFailure: true });
  await app.call("ride_course", { collectionId, courseId });
  assert.match(server.seen.at(-1).headers.authorization, /^Bearer .+/);
});

test("Git: a refused commit leaves the file as it was, an allowed one commits only that file", async (t) => {
  let reply = false;
  const { app } = await open(t, { answer: () => reply });
  assert.equal((await app.call("get_git_status", shop)).connected, false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-git-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.test");
  const file = path.join(root, "open-api.collection.json");
  fs.writeFileSync(path.join(root, "other.txt"), "mine");
  app.repository = new GitWorkspace();
  await app.repository.open(root);

  assert.match((await app.raw("commit_collection", { ...shop, message: "Add" })).text, /refused/);
  assert.equal(fs.existsSync(file), false);
  assert.match(app.asked[0].detail, /collection|Shop/);

  reply = true;
  assert.equal((await app.call("commit_collection", { ...shop, message: "Add collection" })).committed, true);
  assert.equal(git("show", "--name-only", "--format=%s", "HEAD").trim().split(/\n+/).join("|"), "Add collection|open-api.collection.json");
  assert.equal((await app.call("commit_collection", { ...shop, message: "Again" })).committed, false);
  assert.equal(fs.readFileSync(file, "utf8").includes("env-key-81f3c2"), false);
});

test("a Mock rule can be made from a response, and replacing one is asked", async (t) => {
  const { app } = await open(t);
  const { entryId } = await app.call("send_request", { ...shop, requestId: "login" });
  const rule = await app.call("create_mock_from_history", { ...shop, entryId });
  assert.deepEqual([rule.method, rule.path, rule.replaced], ["POST", "/login", false]);
  assert.doesNotMatch(JSON.stringify(app.collection().mock), /issued-token/);
  assert.equal(app.asked.length, 0);
  await app.call("set_mock_rule", { ...shop, index: 0, rule: { method: "get", path: "/orders", mode: "mock", responseMode: "custom", body: "[]" } });
  assert.deepEqual(app.asked.map((item) => item.kind), ["mock"]);
  assert.equal(app.collection().mock.rules[0].method, "GET");
  assert.equal((await app.raw("set_mock_rule", { ...shop, rule: { method: "GET", path: "nope", mode: "mock" } })).failed, true);
});

test("SSE requests are listened to for a while", async (t) => {
  const { app } = await open(t, { handler(_req, res) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("event: tick\ndata: {\"n\":1}\n\ndata: env-key-81f3c2\n\n");
  } });
  const { id } = await app.call("set_request", { ...shop, name: "stream", type: "sse", url: "{{baseUrl}}/events" });
  const started = Date.now();
  const heard = await app.call("send_request", { ...shop, requestId: id, listenMs: 300 });
  assert.ok(Date.now() - started < 3000);
  assert.equal(heard.opened, true);
  assert.deepEqual(heard.events.filter((event) => event.type === "message").map((event) => event.data), ['{\n  "n": 1\n}', "{{API_KEY}}"]);
});

test("the three jobs are prompts, and the guide and collections are resources", async (t) => {
  const { app } = await open(t);
  const { result: { prompts } } = await app.rpc("prompts/list");
  assert.deepEqual(prompts.map((prompt) => prompt.name), ["diagnose_request", "build_ride", "collection_from_code"]);
  const names = new Set(toolDefinitions().map((tool) => tool.name));
  for (const prompt of prompts) {
    const { result } = await app.rpc("prompts/get", { name: prompt.name, arguments: { goal: "sign up, then order" } });
    const text = result.messages[0].content.text;
    for (const [word] of text.matchAll(/\b(?:list|get|set|send|ride|check|review|apply|create|import|delete)_[a-z_]+\b/g))
      assert.ok(names.has(word), `${prompt.name} names ${word}`);
    if (prompt.name === "build_ride") assert.match(text, /sign up, then order/);
  }
  assert.match((await app.rpc("prompts/get", { name: "build_ride" })).error.message, /needs the argument goal/);
  assert.match((await app.rpc("prompts/get", { name: "constructor" })).error.message, /Unknown prompt/);
  const { result: { resources } } = await app.rpc("resources/list");
  assert.deepEqual(resources.map((item) => item.uri), ["free-rider://guide", "free-rider://collections/shop", "free-rider://collections/other"]);
  assert.equal((await app.rpc("resources/templates/list")).result.resourceTemplates.length, 1);
  const { result } = await app.rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.deepEqual(Object.keys(result.capabilities), ["tools", "prompts", "resources"]);

  const modern = await fetch(app.mcp.state().url, { method: "POST",
    headers: { "Content-Type": "application/json", "MCP-Protocol-Version": MODERN_VERSION, "Mcp-Method": "resources/read", "Mcp-Name": "free-rider://guide" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "free-rider://guide", _meta: { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION } } }) }).then((response) => response.json());
  assert.equal(modern.result.resultType, "complete");
  assert.match(modern.result.contents[0].text, /## Variables/);
});

test("recent activity groups repeated reads and is kept short", async (t) => {
  const { app } = await open(t);
  for (let count = 0; count < 3; count += 1) await app.call("get_request", { ...shop, requestId: "orders" });
  await app.raw("get_request", { ...shop, requestId: "nope" });
  const [failed, read] = app.mcp.state().activity;
  assert.deepEqual([read.tool, read.target, read.client, read.count], ["get_request", "orders", "test-agent", 3]);
  assert.equal(failed.ok, false);
  for (let count = 0; count < 60; count += 1) await app.call(count % 2 ? "list_collections" : "list_courses", count % 2 ? {} : shop);
  assert.equal(app.mcp.state().activity.length, 50);
});
