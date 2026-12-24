const test = require("node:test");
const assert = require("node:assert/strict");
const { SECRETS, openApp, openServer } = require("./mcp-app-fixture.cjs");
const { toolDefinitions } = require("../src/modules/mcp/server.cjs");

const FORMS = (value) => [value, encodeURIComponent(value), Buffer.from(value).toString("base64").replace(/=+$/, "")];
function assertClean(text, where) {
  for (const [name, value] of Object.entries({ ...SECRETS, prod: "prod-key-000111" }))
    for (const form of FORMS(value))
      assert.equal(text.includes(form), false, `${where} gave away ${name}: ${text.slice(Math.max(0, text.indexOf(form) - 80), text.indexOf(form) + 60)}`);
}

test("no tool, resource or error gives away Auth, environment values, cookies or tokens", async (t) => {
  const server = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url });
  const used = new Set();
  const run = async (name, args = {}) => {
    used.add(name);
    const { text } = await app.raw(name, args);
    assertClean(text, name);
    return text;
  };
  const shop = { collectionId: "shop" };
  await run("list_collections");
  await run("get_collection", shop);
  await run("list_environments", shop);
  await run("list_requests", shop);
  for (const requestId of ["login", "orders", "fail"]) {
    await run("get_request", { ...shop, requestId });
    await run("send_request", { ...shop, requestId });
    await run("get_last_response", { ...shop, requestId });
  }
  for (const requestId of ["login", "orders", "fail"]) {
    const { runId } = JSON.parse(await run("send_concurrent", { ...shop, requestId, concurrency: 3 }));
    await run("get_concurrent_result", { runId, includeRequests: true });
    await run("get_concurrent_result", { runId, number: 2, maxBodyChars: 100000 });
    await run("stop_concurrent", { runId });
  }
  await run("check_responses", shop);
  await run("get_collection_interceptors", shop);
  await run("list_courses", shop);
  await run("get_course", { ...shop, courseId: "ride" });
  await run("ride_course", { ...shop, courseId: "ride", maxBodyChars: 100000 });
  const history = JSON.parse(await run("list_network_history", { limit: 200 }));
  for (const { id } of history) await run("get_network_entry", { id });
  await run("export_collection", shop);
  await run("get_mock_server", shop);
  await run("list_mock_rules", shop);
  await run("create_mock_from_history", { ...shop, entryId: history.find((item) => item.name === "orders").id });
  await run("set_mock_rule", { ...shop, index: 0, rule: { method: "GET", path: "/x", mode: "mock", responseMode: "custom", body: "{}" } });
  await run("delete_mock_rule", { ...shop, index: 0 });
  await run("set_mock_scenario", { ...shop, name: "A" });
  await run("delete_mock_scenario", { ...shop, scenarioId: "busy" });
  await run("start_mock_server", shop);
  await run("select_mock_scenario", { ...shop, scenarioId: "" });
  await run("stop_mock_server");
  await run("get_openapi_spec", shop);
  await run("set_openapi_source", { ...shop, source: "https://user:pw@spec.example/x?token=" + SECRETS.query });
  await run("unlink_openapi", shop);
  const review = await run("review_openapi", { ...shop, document: JSON.stringify({ openapi: "3.0.0", info: { title: "S", version: "1" }, paths: { "/new": { get: { responses: { 200: { description: "ok" } } } } } }) });
  await run("apply_openapi_review", { reviewId: JSON.parse(review).reviewId, selectedIds: ["*"] });
  await run("get_git_status", { ...shop, includeDiff: true });
  await run("commit_collection", { ...shop, message: "x" });
  await run("set_request", { ...shop, requestId: "orders", name: "Orders" });
  await run("set_collection", { ...shop, description: "d" });
  await run("set_folder", { ...shop, path: "admin", vars: { a: "b" } });
  await run("set_environment", { ...shop, environmentId: "local", variables: [{ name: "page", value: "3" }] });
  await run("set_course", { ...shop, courseId: "ride", requestIds: ["orders"] });
  await run("import_curl", { ...shop, curl: "curl https://x.example/a" });
  await run("set_collection_interceptors", { ...shop, enabled: false });
  await run("delete_course", { ...shop, courseId: "ride" });
  await run("delete_item", { ...shop, type: "variable", environmentId: "local", id: "API_KEY" });
  assert.deepEqual(toolDefinitions().map((tool) => tool.name).filter((name) => !used.has(name)), [], "every tool is covered here");

  for (const uri of ["free-rider://guide", "free-rider://collections/shop", "free-rider://collections/none"])
    assertClean(JSON.stringify(await app.rpc("resources/read", { uri })), uri);
  assertClean(JSON.stringify(await app.rpc("resources/list")), "resources/list");
});

test("a hidden environment value shows which variable it came from", async (t) => {
  const server = await openServer(t);
  const app = await openApp(t, { baseUrl: server.url });
  const { body, logs, request } = await app.call("send_request", { collectionId: "shop", requestId: "orders" });
  assert.deepEqual(logs, ["key {{API_KEY}}"]);
  assert.match(body, /\[REDACTED\]/);
  assert.match(request.url, /page=2/);
  assert.equal(request.url.startsWith(server.url), true, "the address itself stays readable");
  const { list } = { list: await app.call("list_environments", { collectionId: "shop" }) };
  assert.deepEqual(list[0].variables.map(({ name, enabled, hasValue, looksSecret }) => [name, enabled, hasValue, looksSecret]), [
    ["baseUrl", true, true, false], ["API_KEY", true, true, true], ["DB_PASSWORD", false, true, true], ["page", true, true, false],
  ]);
});

test("hidden values can be sent back unchanged, and are never stored as [REDACTED]", async (t) => {
  const app = await openApp(t, { baseUrl: "http://127.0.0.1:9" });
  const shop = { collectionId: "shop", requestId: "orders" };
  const read = await app.call("get_request", shop);
  assert.equal(read.query[0].value, "[REDACTED]");
  await app.call("set_request", { ...shop, query: [...read.query, { key: "sort", value: "new", enabled: true }] });
  assert.deepEqual(app.collection().requests[1].query.map((row) => row.value), [SECRETS.query, "{{page}}", "new"]);
  const wrong = await app.raw("set_request", { ...shop, headers: [{ key: "X-New", value: "[REDACTED]" }] });
  assert.match(wrong.text, /Leave this field out/);
  assert.equal(JSON.stringify(app.saved).includes("[REDACTED]"), false);
  const script = await app.call("get_collection_interceptors", { collectionId: "shop" });
  assert.match(script.before, /\[REDACTED\]/);
  await app.call("set_collection_interceptors", { collectionId: "shop", before: script.before, enabled: true });
  assert.match(app.collection().interceptors.before, new RegExp(SECRETS.script));
});
