import test from "node:test";
import assert from "node:assert/strict";
import { addResponse, onlyReads } from "../src/ui/response-log.mjs";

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
