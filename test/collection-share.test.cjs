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
