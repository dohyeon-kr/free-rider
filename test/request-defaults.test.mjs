import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { request, normalize, bodyTypes } from "../src/ui/model.js";

const require = createRequire(import.meta.url);
const { newRequest, BODY_TYPES: MCP_BODY_TYPES } = require("../src/modules/mcp/server.cjs");

function withoutId(value) {
  const { id, ...rest } = value;
  return rest;
}

test("MCP-created requests match the app's new request shape", () => {
  for (const type of ["http", "sse", "websocket"])
    assert.deepEqual(withoutId(newRequest("auth", type)), withoutId(request("auth", type)));
});

test("the app and MCP agree on the supported body types", () => {
  assert.deepEqual(bodyTypes().map(([value]) => value), [...MCP_BODY_TYPES]);
  assert.ok(bodyTypes().some(([value]) => value === "form-urlencoded"));
});

test("normalizing saved collections keeps legacy requests free of new form fields", () => {
  const col = {
    title: "Legacy",
    requests: [{ id: "r1", method: "POST", url: "https://example.com", body: "{}", bodyType: "json" }],
    environments: [{ id: "e1", name: "Local", values: {} }],
  };
  normalize(col);
  assert.equal(Object.hasOwn(col.requests[0], "form"), false);
  assert.equal(col.requests[0].bodyType, "json");
  assert.equal(col.requests[0].body, "{}");
});
