import test from "node:test";
import assert from "node:assert/strict";
import { addResponse, environmentPrint, onlyReads, requestPrint } from "../src/ui/response-log.mjs";

const answer = (name, size) => ({ name, response: { status: 200, body: "x".repeat(size) } });

test("the newest response comes first and the number of entries is limited", () => {
  let log = [];
  for (let index = 0; index < 5; index++) log = addResponse(log, answer(String(index), 1), { limit: 3 });
  assert.deepEqual(log.map(({ name }) => name), ["4", "3", "2"]);
  assert.equal(new Set(log.map(({ key }) => key)).size, 3);
});

test("old large bodies are let go, but the two newest always stay to be compared", () => {
  let log = [];
  for (const name of ["a", "b", "c", "d"]) log = addResponse(log, answer(name, 40), { most: 50 });
  assert.deepEqual(log.map(({ name, response }) => [name, !!response]), [["d", true], ["c", true], ["b", false], ["a", false]]);
});

test("only methods that read are sent to another environment without asking", () => {
  for (const method of ["GET", "HEAD", "OPTIONS", "get"]) assert.equal(onlyReads(method), true, method);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "QUERYX", ""]) assert.equal(onlyReads(method), false, method);
});

test("a request is a different one when anything sent changed, not when it is renamed", () => {
  const request = { id: "r", name: "A", url: "/a?page=1", headers: [], description: "" };
  const col = { headers: [], folders: [], vars: [], authConfig: { type: "none" }, interceptors: {} };
  const print = requestPrint(request, col);
  assert.equal(requestPrint({ ...request, name: "B", description: "new" }, col), print);
  assert.notEqual(requestPrint({ ...request, url: "/a?page=2" }, col), print);
  assert.notEqual(requestPrint(request, { ...col, authConfig: { type: "bearer", token: "t" } }), print, "inherited from the collection");
  const values = { baseUrl: "http://a" };
  assert.equal(environmentPrint({ name: "x", values }), environmentPrint({ name: "y", values, disabled: [] }));
  assert.notEqual(environmentPrint({ values }), environmentPrint({ values, disabled: ["baseUrl"] }));
});
