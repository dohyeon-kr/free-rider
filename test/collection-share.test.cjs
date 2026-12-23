const test = require("node:test");
const assert = require("node:assert/strict");
const { shareCollection, directSecrets } = require("../src/modules/workspace/share.mjs");
const { parseCollectionFile } = require("../src/modules/workspace/collection-file.cjs");

const sample = () => ({
  id: "c1", version: 3, title: "Team API", sourceFile: "/private/openapi.json", syncUndo: { requests: [] },
  authConfig: { type: "bearer", token: "literal-collection-token" },
  headers: [{ key: "X-Api-Key", value: "literal-key", enabled: true }, { key: "Accept", value: "application/json", enabled: true }],
  vars: [{ key: "accessToken", value: "literal-var", enabled: true }, { key: "tokenType", value: "Bearer", enabled: true }],
  folders: [{ path: "admin", headers: [], vars: [], authConfig: { type: "basic", username: "me", password: "literal-password" } }],
  environments: [{ id: "e1", name: "Local", values: { baseUrl: "http://a", token: "env-token" }, file: { path: "/private/.env", text: "token=env-token" } }],
  requests: [
    { id: "r1", name: "Me", method: "GET", url: "{{baseUrl}}/me", headers: [{ key: "authorization", value: "Bearer literal-header" }], query: [{ key: "api_key", value: "literal-query" }, { key: "page", value: "1" }], vars: [], authConfig: { type: "bearer", token: "{{token}}" } },
    { id: "r2", name: "Stream", type: "sse", url: "", headers: [{ key: "Authorization", value: "Bearer {{token}}" }], query: [], vars: [], authConfig: { type: "inherit", token: "left-behind-token" } },
  ],
});

test("shared files leave out credentials typed directly and keep {{variables}}", () => {
  const original = sample();
  const shared = shareCollection(original);
  const text = JSON.stringify(shared);
  assert.doesNotMatch(text, /literal-|left-behind|env-token|private/);
  assert.equal(shared.requests[0].authConfig.token, "{{token}}");
  assert.equal(shared.requests[1].headers[0].value, "Bearer {{token}}");
  assert.equal(shared.headers[1].value, "application/json");
  assert.equal(shared.vars[1].value, "Bearer");
  assert.equal(shared.folders[0].authConfig.username, "me");
  assert.deepEqual(shared.environments[0].values, { baseUrl: "", token: "" });
  assert.deepEqual(original, sample(), "the open workspace is not modified");
});

test("credentials are kept only when the user asks for them", () => {
  const text = JSON.stringify(shareCollection(sample(), { includeSecrets: true }));
  for (const value of ["literal-collection-token", "literal-key", "literal-var", "literal-password", "literal-header", "literal-query"])
    assert.match(text, new RegExp(value));
  assert.doesNotMatch(text, /env-token|private/);
});

test("the warning names each place without repeating the value", () => {
  const found = directSecrets(sample());
  assert.equal(found.length, 7);
  assert.ok(found.some((line) => line.includes("Me") && line.includes("authorization")));
  assert.doesNotMatch(found.join("\n"), /literal-|left-behind/);
});

test("a collection exported by this version can be imported again", () => {
  const value = parseCollectionFile(JSON.stringify(shareCollection(sample())));
  assert.equal(value.requests.length, 2);
  assert.equal(value.version, 3);
});

test("older collection files still open", () => {
  const { requests, environments } = sample();
  for (const version of [1, 2])
    assert.equal(parseCollectionFile(JSON.stringify({ version, requests: requests.slice(0, 1), environments })).version, version);
});

test("unreadable collection files explain the reason", () => {
  assert.throws(() => parseCollectionFile("{ nope"), /JSON/);
  assert.throws(() => parseCollectionFile('{"openapi":"3.0.0","paths":{}}'), /OpenAPI/);
  assert.throws(() => parseCollectionFile(JSON.stringify({ ...sample(), version: 4 })), /업데이트/);
  assert.throws(() => parseCollectionFile("[]"), /컬렉션 파일/);
  assert.throws(() => parseCollectionFile(JSON.stringify({ version: 3, requests: [{}], environments: [{ id: "e", values: {} }] })), /컬렉션 파일/);
});

const blanked = (request, extra = {}) =>
  directSecrets({ id: "c", requests: [{ name: "R", ...request }], ...extra }).map((line) => line.split(" · ")[1]);
const headers = (values) => blanked({ headers: Object.entries(values).map(([key, value]) => ({ key, value })) }).map((line) => line.replace("Header ", ""));
const query = (values) => blanked({ query: Object.entries(values).map(([key, value]) => ({ key, value })) }).map((line) => line.replace("Param ", ""));

test("key headers, signed parameters and form passwords count as credentials", () => {
  const keys = { "X-Auth-Key": "a", "Ocp-Apim-Subscription-Key": "a", "Access-Key": "a", "X-Functions-Key": "a", "Set-Cookie": "sid=1" };
  assert.deepEqual(headers({ ...keys, "Idempotency-Key": "a", "X-Partition-Key": "a" }), Object.keys(keys));
  assert.deepEqual(query({ sig: "a", serviceKey: "a", "X-Amz-Signature": "a", design: "a" }), ["sig", "serviceKey", "X-Amz-Signature"]);
  assert.deepEqual(blanked({ form: [{ key: "username", value: "me" }, { key: "password", value: "p" }] }), ["Form password"]);
});

test("a parameter named just key counts only when its value looks like an API key", () => {
  assert.deepEqual(query({ key: "AIzaSyA-1234567890abcdefghijklmnopqrstu" }), ["key"]);
  for (const value of ["name", "42", "created_at", "notification-settings-page", "{{apiKey}}"]) assert.deepEqual(query({ key: value }), []);
});

test("page, form-guard and retry tokens are shared", () => {
  assert.deepEqual(query({ pageToken: "a", page_token: "a", nextToken: "a", nextPageToken: "a", "continuation-token": "a" }), []);
  assert.deepEqual(headers({ "X-CSRF-Token": "a", "Idempotency-Token": "a" }), []);
  assert.deepEqual(query({ accessToken: "a", refresh_token: "a" }), ["accessToken", "refresh_token"]);
});

test("a value is blank only when something is typed next to the variables", () => {
  for (const value of ["Bearer {{token}}", "{{scheme}} {{token}}", "Basic {{id}}:{{secret}}", 'Signature keyId="{{id}}",signature="{{s}}"'])
    assert.deepEqual(headers({ Authorization: value }), [], value);
  assert.deepEqual(headers({ Cookie: "sid={{sid}}" }), []);
  for (const value of ["Bearer {{p}}typed", "Bearer typed{{p}}", "Bearer {{p}}dHlwZWQ=="]) assert.deepEqual(headers({ Authorization: value }), ["Authorization"], value);
  assert.deepEqual(blanked({ authConfig: { type: "bearer", token: "{{p}}typed" } }), ["Auth의 Bearer Token"]);
});

test("mock rule headers and conditions leave credentials out", () => {
  const collection = { id: "c", requests: [], mock: { rules: [{ method: "GET", path: "/me", body: "{}", headers: { "Set-Cookie": "sid=typed", "X-Page": "1" }, when: { headers: { authorization: "Bearer typed" }, query: { api_key: "typed", page: "1" } } }] } };
  const [rule] = shareCollection(collection).mock.rules;
  assert.deepEqual(rule.headers, { "Set-Cookie": "", "X-Page": "1" });
  assert.deepEqual(rule.when, { headers: { authorization: "" }, query: { api_key: "", page: "1" } });
  assert.equal(directSecrets(collection)[0], "Mock GET /me · Header Set-Cookie");
});
