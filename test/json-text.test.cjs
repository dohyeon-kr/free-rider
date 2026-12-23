const test = require("node:test");
const assert = require("node:assert/strict");
const { formatJson, parseJsonExact } = require("../src/modules/runner/json-text.mjs");
const { extract } = require("../src/modules/runner/request.cjs");

test("formatting keeps every number exactly as the server sent it", () => {
  const out = formatJson('{"id":12345678901234567890,"price":1.0,"e":1E3,"s":"a\\u0041 { [ , :","n":[],"o":{},"l":[1,{"a":null}]}');
  assert.match(out, /"id": 12345678901234567890/);
  assert.match(out, /"price": 1\.0/);
  assert.match(out, /"e": 1E3/);
  assert.match(out, /"s": "a\\u0041 \{ \[ , :"/);
  assert.match(out, /"n": \[\]/);
});
test("formatting matches JSON.stringify for ordinary values", () => {
  const value = { a: [1, 2, { b: "한글 \" \\ \n" }], c: true, d: null, e: {}, f: [], g: -1.5 };
  for (const text of [JSON.stringify(value), JSON.stringify(value, null, 7)])
    assert.equal(formatJson(text), JSON.stringify(value, null, 2));
  assert.equal(formatJson(' "x" '), '"x"');
});
test("invalid JSON is rejected instead of being reshaped", () => {
  for (const text of ["", "{a:1}", '{"a":1', "<html>"]) assert.throws(() => formatJson(text), SyntaxError);
});
test("large ids survive parsing and response extraction", () => {
  assert.equal(String(parseJsonExact('{"id":12345678901234567890}').id), "12345678901234567890");
  assert.equal(parseJsonExact('{"id":42}').id, 42);
  assert.deepEqual(extract('{"data":{"id":12345678901234567890,"n":7}}', { id: "data.id", n: "data.n" }), { id: "12345678901234567890", n: "7" });
});
test("extraction accepts the JSONPath that Track copies", () => {
  const body = '{"items":[{"id":"a","odd key":"b"}],"$":{"token":"literal-dollar"}}';
  assert.deepEqual(
    extract(body, { a: "items.0.id", b: "$.items[0].id", c: '$.items[0]["odd key"]', d: "$.token" }),
    { a: "a", b: "a", c: "b", d: "literal-dollar" },
  );
  assert.throws(() => extract(body, { x: "$.nope" }), /\$\.nope/);
});
test("very long strings and escaped quotes are formatted", () => {
  const value = { long: "x".repeat(20 * 1024 * 1024), "a\\": "\\\"", b: "\\" };
  assert.equal(formatJson(JSON.stringify(value)) === JSON.stringify(value, null, 2), true);
});

test("extract goes into objects and lists only, never into a text", () => {
  const body = '{"accessToken":"issued-token","n":12345,"list":["ab","cd"],"odd":{"length":3,"0":"zero"}}';
  for (const path of ["$.accessToken[0]", "$.accessToken.0", "accessToken.0", '$["accessToken"]["3"]', "$.accessToken.length", "$.accessToken.at", "$.list[0][1]", "$.list[0].length", "$.n.0", "$.list.map.name", "$.odd.constructor.name"])
    assert.throws(() => extract(body, { x: path }), /찾을 수 없/, path);
  assert.deepEqual(extract(body, { a: "$.list[1]", b: "$.list.length", c: "$.odd.length", d: "$.odd[0]", e: "$.accessToken" }),
    { a: "cd", b: "2", c: "3", d: "zero", e: "issued-token" });
});
