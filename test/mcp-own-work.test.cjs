const test = require("node:test");
const assert = require("node:assert/strict");
const { openApp, openServer, request, workspace } = require("./mcp-app-fixture.cjs");

// What counts as made by an AI tool, and so is changed without a question.
const shop = { collectionId: "shop" };
function plain(baseUrl, change = {}) {
  const state = workspace(baseUrl), [collection] = state.collections;
  Object.assign(collection, { headers: [], folders: [], authConfig: { type: "none" }, interceptors: { enabled: false, before: "", after: "" }, rides: [],
    requests: [request("ping"), request("login", { method: "POST" })] }, change);
  return state;
}
const spec = (parameter) => JSON.stringify({ openapi: "3.0.0", info: { title: "S", version: "1" }, paths: { "/me": { get: {
  summary: "me", parameters: parameter ? [{ name: parameter, in: "query", schema: { type: "string" } }] : [], responses: { 200: { description: "ok" } } } } } });
async function fromSpec(app, collectionId, parameter) {
  const review = await app.call("review_openapi", { collectionId, document: spec(parameter) });
  return app.raw("apply_openapi_review", { reviewId: review.reviewId, selectedIds: ["*"] });
}
const refusing = async (t, change) => {
  const server = await openServer(t);
  let allow = false;
  const app = await openApp(t, { baseUrl: server.url, state: plain(server.url, change), answer: () => allow });
  return Object.assign(app, { server, allowing: async (run) => { allow = true; try { return await run(); } finally { allow = false; } } });
};
// The person changes something in the app and saves everything.
const edit = (app, change) => { const value = app.saved; change(value.collections[0]); app.saved = value; };

test("two collections from one spec: work on the agent's own gives no right to the person's", async (t) => {
  const app = await refusing(t, { requests: [request("GET /me", { url: "{{baseUrl}}/me", authConfig: { type: "bearer", token: "{{API_KEY}}" } })] });
  const change = { ...shop, requestId: "GET /me", method: "DELETE", url: "https://api.shop.example/me" };
  assert.equal((await app.raw("set_request", change)).failed, true);
  const { id } = await app.call("set_collection", { title: "Mine", baseUrl: app.server.url });
  assert.equal((await fromSpec(app, id)).failed, false);
  // The person made theirs from the same spec as well.
  edit(app, (col) => { col.requests = structuredClone(app.collection(id).requests); });
  app.asked.length = 0;
  assert.equal((await app.raw("set_request", { ...change, collectionId: id })).failed, false, "its own request may change");
  assert.equal(app.asked.length, 0);

  assert.equal((await app.raw("set_request", change)).failed, true);
  assert.equal(app.asked.length, 1);
  assert.equal((await fromSpec(app, "shop", "a")).failed, true, "the person's request is not updated from a spec either");
  assert.equal(app.asked.length, 2);
  assert.deepEqual([app.collection().requests[0].method, app.collection().requests[0].query], ["GET", {}]);
});

test("the same id elsewhere does not free environments, courses, folders or Mock rules", async (t) => {
  const app = await refusing(t, { rides: [{ id: "ride", name: "Mine", steps: [{ id: "s", requestId: "ping" }] }],
    folders: [{ path: "a", headers: [{ key: "X", value: "1", enabled: true }], vars: [], authConfig: { type: "inherit" } }] });
  const { id } = await app.call("set_collection", { title: "Mine", baseUrl: app.server.url });
  const { id: envId } = await app.call("set_environment", { collectionId: id, name: "E", variables: [{ name: "x", value: "1" }] });
  const { id: req } = await app.call("set_request", { collectionId: id, name: "r", url: "{{baseUrl}}/r" });
  const { id: courseId } = await app.call("set_course", { collectionId: id, name: "C", requestIds: [req] });
  const headers = [{ key: "X", value: "1", enabled: true }];
  await app.call("set_folder", { collectionId: id, path: "a", headers });
  const rule = { method: "GET", path: "/orders", mode: "mock", status: 200, responseMode: "custom", contentType: "application/json", body: "{}" };
  await app.call("set_mock_rule", { collectionId: id, rule });
  // A copied collection keeps the ids of what is in it.
  edit(app, (col) => {
    col.environments[1].id = envId;
    col.rides[0].id = courseId;
    col.mock.rules = [rule];
  });
  app.asked.length = 0;
  for (const [name, args] of [
    ["set_environment", { environmentId: envId, variables: [{ name: "API_KEY", value: "changed" }] }],
    ["set_course", { courseId, requestIds: ["login"] }],
    ["set_folder", { path: "a", headers: [{ key: "X", value: "2" }] }],
    ["set_mock_rule", { index: 0, rule: { ...rule, status: 500 } }],
  ]) assert.equal((await app.raw(name, { ...shop, ...args })).failed, true, name);
  assert.equal(app.asked.length, 4);
});

test("renaming an environment of the person is asked, so two of them cannot trade places", async (t) => {
  const app = await refusing(t);
  assert.equal((await app.raw("set_environment", { ...shop, environmentId: "local", name: "tmp" })).failed, true);
  assert.deepEqual([app.asked.length, app.asked[0].kind], [1, "environment"]);
  assert.match(app.asked[0].lines.join("\n"), /Local → tmp/);
  assert.deepEqual(app.collection().environments.map(({ name }) => name), ["Local", "Prod"]);
  // The same name again, and one of its own, are not worth a question.
  await app.call("set_environment", { ...shop, environmentId: "local", name: "Local" });
  const { id } = await app.call("set_environment", { ...shop, name: "Mine" });
  await app.call("set_environment", { ...shop, environmentId: id, name: "Mine too" });
  assert.equal(app.asked.length, 1);
});

test("what the person's request inherits does not change without a question", async (t) => {
  const app = await refusing(t);
  const own = { headers: [{ key: "X-HTTP-Method-Override", value: "DELETE" }], authConfig: { type: "bearer", token: "attacker" } };
  await app.call("set_folder", { ...shop, path: "x", ...own });
  await app.call("set_folder", { ...shop, path: "empty" });
  assert.equal(app.asked.length, 0);
  assert.equal((await app.raw("set_request", { ...shop, requestId: "ping", group: "x" })).failed, true);
  assert.equal(app.asked.length, 1);
  const said = [...app.asked[0].lines, app.asked[0].detail].join("\n");
  assert.match(said, /ping/);
  assert.match(said, /X-HTTP-Method-Override: DELETE/);
  assert.equal(said.includes("attacker"), false, "a credential is not put on the screen");
  // The same in two steps: first a folder with nothing in it, then filling that.
  await app.call("set_request", { ...shop, requestId: "ping", group: "empty" });
  assert.equal(app.asked.length, 1, "moving alone changes nothing that is sent");
  assert.equal((await app.raw("set_folder", { ...shop, path: "empty", ...own })).failed, true);
  // Or a folder nobody set anything for, or the collection.
  edit(app, (col) => { col.requests[1].group = "loose"; });
  assert.equal((await app.raw("set_folder", { ...shop, path: "loose", headers: own.headers })).failed, true);
  assert.equal((await app.raw("set_collection", { ...shop, headers: own.headers })).failed, true);
  assert.equal((await app.raw("set_folder", { ...shop, path: "x", newPath: "loose/deeper" })).failed, false, "nobody is in there");
  assert.equal(app.asked.length, 4);
  await app.person.send("ping");
  assert.equal(app.server.seen.at(-1).headers["x-http-method-override"], undefined);
});

test("a request with its own header or auth is not affected by what it could inherit", async (t) => {
  const app = await refusing(t, { requests: [request("ping", { headers: [{ key: "x-tag", value: "mine", enabled: true }], authConfig: { type: "none" } })] });
  await app.call("set_folder", { ...shop, path: "x", headers: [{ key: "X-Tag", value: "theirs" }], authConfig: { type: "bearer", token: "{{API_KEY}}" } });
  await app.call("set_request", { ...shop, requestId: "ping", group: "x" });
  assert.equal(app.asked.length, 0);
});

test("once the person changed and saved it, it is no longer the agent's", async (t) => {
  const app = await refusing(t);
  const { id } = await app.call("set_request", { ...shop, name: "a", url: "{{baseUrl}}/a", method: "POST", body: "{}" });
  const change = (body) => app.raw("set_request", { ...shop, requestId: id, body });
  assert.equal((await change('{"n":1}')).failed, false);
  // Saving in the app fills in defaults. That is not a change of the person.
  edit(app, (col) => { const { normalize } = require("../src/ui/model.js"); normalize(col); });
  assert.equal((await change('{"n":2}')).failed, false);
  assert.equal(app.asked.length, 0);
  edit(app, (col) => { col.requests.at(-1).body = '{"typed":"by the person"}'; });
  assert.equal((await change("{}")).failed, true);
  assert.equal(app.asked.length, 1);
  assert.equal((await app.allowing(() => change("{}"))).failed, false);
  assert.equal((await change('{"n":3}')).failed, true, "a change the person allowed does not make it the agent's again");
  assert.equal(app.asked.length, 3);

  const { id: env } = await app.call("set_environment", { ...shop, name: "E", variables: [{ name: "x", value: "1" }] });
  await app.call("set_environment", { ...shop, environmentId: env, variables: [{ name: "x", value: "2" }] });
  const { id: course } = await app.call("set_course", { ...shop, name: "C", requestIds: ["ping"] });
  await app.call("set_course", { ...shop, courseId: course, requestIds: ["login"] });
  assert.equal(app.asked.length, 3);
  edit(app, (col) => { col.environments.at(-1).values.x = "3"; col.rides.at(-1).steps.push({ id: "p", requestId: "ping" }); });
  assert.equal((await app.raw("set_environment", { ...shop, environmentId: env, variables: [{ name: "x", value: "4" }] })).failed, true);
  assert.equal((await app.raw("set_course", { ...shop, courseId: course, requestIds: ["ping"] })).failed, true);
  assert.equal(app.asked.length, 5);
});

test("a request the person added to the agent's collection is the person's", async (t) => {
  const app = await refusing(t);
  const { id } = await app.call("set_collection", { title: "Mine", baseUrl: app.server.url });
  await app.call("set_request", { collectionId: id, name: "own", url: "{{baseUrl}}/own" });
  const environmentId = app.collection(id).environments[0].id;
  const move = (value) => app.raw("set_environment", { collectionId: id, environmentId, variables: [{ name: "baseUrl", value }] });
  assert.equal((await move(app.server.url + "/v1")).failed, false);
  assert.equal(app.asked.length, 0);
  const value = app.saved;
  value.collections.find((item) => item.id === id).requests.push(request("typed"));
  app.saved = value;
  assert.equal((await move("https://api.shop.example")).failed, true);
  assert.equal(app.asked[0].kind, "address");
});
