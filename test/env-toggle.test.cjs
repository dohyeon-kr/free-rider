const test = require("node:test");
const assert = require("node:assert/strict");
const { activeValues, explainOff, isOff, offVariablesUsed, setOff } = require("../src/modules/env/active.mjs");
const { EnvironmentStore, mergeVariableScopes } = require("../src/modules/env/index.cjs");
const { shareCollection } = require("../src/modules/workspace/share.mjs");
const { execute } = require("../src/modules/runner/index.cjs");

const environment = () => ({ id: "e1", name: "Local", values: { baseUrl: "http://127.0.0.1:1", token: "kept" }, disabled: ["token"] });

test("an environment from an earlier version has everything switched on", () => {
  const values = { baseUrl: "http://a", token: "t" };
  for (const disabled of [undefined, null, "token", {}])
    assert.deepEqual(activeValues({ id: "e", name: "Local", values, disabled }), values);
  assert.deepEqual(activeValues(undefined), {});
});

test("a switched-off variable keeps its value and is left out of requests", () => {
  const env = environment();
  assert.deepEqual(activeValues(env), { baseUrl: "http://127.0.0.1:1" });
  assert.equal(env.values.token, "kept");
  assert.equal(isOff(env, "token"), true);
  setOff(env, []);
  assert.equal("disabled" in env, false, "nothing is added to the file when all are on");
  assert.equal(activeValues(env).token, "kept");
});

test("a captured token does not bring a switched-off variable back", () => {
  const store = new EnvironmentStore(), env = environment();
  store.capture("e1", { token: "captured", other: "x" });
  const scope = { ...env, values: mergeVariableScopes({}, activeValues(env), {}) };
  assert.deepEqual(store.resolve(scope), { baseUrl: "http://127.0.0.1:1", other: "x" });
  assert.equal(store.resolve({ ...scope, disabled: undefined }).token, "captured");
  // A collection variable of the same name still works, as if the row were not there.
  assert.equal(store.resolve({ ...env, values: mergeVariableScopes({ token: "shared" }, activeValues(env), {}) }).token, "shared");
});

test("a request says that the variable is off, not that it is missing", async () => {
  const env = environment();
  const sent = () => assert.fail("nothing may be sent");
  for (const request of [
    { method: "GET", url: "{{baseUrl}}/{{token}}" },
    { method: "GET", url: "{{baseUrl}}/", headers: { "X-Token": "{{token}}" } },
    { method: "GET", url: "{{baseUrl}}/", query: [{ key: "q", value: "{{token}}" }] },
    { method: "GET", url: "{{baseUrl}}/", auth: true },
    { method: "GET", url: "{{baseUrl}}/", authConfig: { type: "bearer", token: "" } },
    { method: "GET", url: "{{baseUrl}}/", authConfig: { type: "basic", username: "me", password: "{{token}}" } },
    { method: "POST", url: "{{baseUrl}}/", body: '{"t":"{{token}}"}' },
    { method: "POST", url: "{{baseUrl}}/", bodyType: "form-urlencoded", form: [{ key: "t", value: "{{token}}" }] },
    { method: "POST", url: "{{baseUrl}}/", bodyType: "multipart", body: JSON.stringify({ __freeRiderMultipart: 1, parts: [{ kind: "text", key: "t", value: "{{token}}" }] }) },
  ])
    await assert.rejects(execute(request, activeValues(env), undefined, undefined, undefined, undefined, sent), (error) => {
      assert.equal(error.missingVariable, "token");
      assert.match(explainOff(error, env).message, /^Local 환경에서 token 변수를 꺼 두어/);
      return true;
    });
  await assert.rejects(execute({ method: "GET", url: "{{nope}}/" }, activeValues(env)), (error) =>
    /환경변수 nope를 설정하세요/.test(explainOff(error, env).message));
});

test("the log names only the switched-off variables that the request uses", () => {
  const env = { ...environment(), disabled: ["token", "unused", "KEY"] };
  assert.deepEqual(offVariablesUsed(env, { url: "/{{ token }}" }), ["token"]);
  const scripts = { enabled: true, before: 'ctx.env.get("KEY")', after: "" };
  assert.deepEqual(offVariablesUsed(env, { url: "/" }, scripts), ["KEY"]);
  assert.deepEqual(offVariablesUsed(env, { url: "/" }, { ...scripts, enabled: false }), []);
  assert.deepEqual(offVariablesUsed({ values: {} }, { url: "/{{token}}" }), []);
});

test("shared files look the same whether a variable is on or off", () => {
  const collection = { id: "c", version: 3, requests: [], environments: [environment()] };
  const on = structuredClone(collection);
  delete on.environments[0].disabled;
  assert.equal(JSON.stringify(shareCollection(collection)), JSON.stringify(shareCollection(on)));
});
