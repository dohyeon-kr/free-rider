import test from "node:test";
import assert from "node:assert/strict";
import { align, changesEveryTime, diffHeaders, pathLabel, ResponseDiff, sameBody } from "../src/ui/response-diff.mjs";

const text = (side) => side && side.before + side.changed + side.after;
const compare = (left, right, options) => new ResponseDiff(
  typeof left === "string" ? left : JSON.stringify(left), typeof right === "string" ? right : JSON.stringify(right), options);
const changed = (diff) => diff.lines(0, 1e9).filter((row) => row.type !== "same").map((row) => [row.type, text(row.l), text(row.r)]);

test("the order of keys and the spacing do not count", () => {
  const diff = compare('{"a":1,"b":{"c":2,"d":[1,2]}}', '{\n "b": {"d":[1, 2], "c": 2.0},\n "a": 1}');
  assert.deepEqual(diff.summary, { json: true, changes: 0, skipped: 0, total: diff.summary.total });
  assert.deepEqual(changed(diff), []);
});

test("shows the lines whose value changed, next to each other", () => {
  const diff = compare({ plan: "free", seats: 1, old: true, tags: ["a"] }, { seats: 2, plan: "pro", tags: "a", fresh: { x: 1 } });
  assert.deepEqual(changed(diff), [
    ["change", '"plan": "free"', '"plan": "pro"'],
    ["change", '"seats": 1', '"seats": 2'],
    ["remove", '"old": true', null],
    ["change", '"tags": [', '"tags": "a"'],
    ["remove", '"a"', null],
    ["remove", "]", null],
    ["add", null, '"fresh": {'],
    ["add", null, '"x": 1'],
    ["add", null, "}"],
  ]);
  assert.equal(diff.summary.changes, 5);
});

test("marks the part of the line that is different", () => {
  const [row] = compare({ url: "https://dev.example.com/a" }, { url: "https://staging.example.com/a" }).lines(1, 2);
  assert.equal(row.l.changed, "dev");
  assert.equal(row.r.changed, "staging");
  const [emoji] = compare({ a: "😀" }, { a: "😁" }).lines(1, 2);
  assert.equal(emoji.l.changed, "😀");
});

test("numbers JavaScript cannot hold are compared as written", () => {
  assert.equal(compare('{"n":12345678901234567890}', '{"n":12345678901234567891}').summary.changes, 1);
  assert.equal(compare('{"n":0.12345678901234567}', '{"n":0.12345678901234568}').summary.changes, 1);
  assert.equal(compare('{"n":1.0}', '{"n":1}').summary.changes, 0);
  assert.equal(compare('{"n":1}', '{"n":"1"}').summary.changes, 1);
});

test("one item added to a list does not change the ones after it", () => {
  const items = (...ids) => ids.map((id) => ({ id, name: "n" + id }));
  assert.equal(compare(items(1, 2, 3), items(9, 1, 2, 3)).summary.changes, 1);
  assert.equal(compare([1, 2, 3], [1, 3]).summary.changes, 1);
  // The same thing is found by its id although it changed too.
  const diff = compare([{ id: 1, v: "a" }, { id: 2, v: "b" }], [{ id: 7, v: "x" }, { id: 1, v: "A" }, { id: 2, v: "b" }]);
  assert.deepEqual(changed(diff).filter(([type]) => type === "change"), [["change", '"v": "a"', '"v": "A"']]);
});

test("a different order in a list is a change", () => {
  assert.ok(compare([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }]).summary.changes > 0);
});

test("chosen values can be left out, for every item of a list", () => {
  const body = (at, plan) => ({ meta: { at }, items: [{ at, plan }, { at, plan }] });
  const diff = compare(body(1, "free"), body(2, "free"), { paths: [["items", null, "at"], ["meta"]] });
  assert.equal(diff.summary.changes, 0);
  assert.equal(diff.summary.skipped, 3);
  assert.equal(compare(body(1, "free"), body(2, "pro"), { paths: [["items", null, "at"], ["meta"]] }).summary.changes, 2);
  assert.equal(pathLabel(["items", null, "at"]), "items[*].at");
  assert.equal(pathLabel(["a b", "이름"]), '["a b"].이름');
  assert.equal(compare({ gone: 1, a: 1 }, { a: 1 }, { paths: [["gone"]] }).summary.changes, 0);
});

test("times and ids can be left out together, but only when both sides have one", () => {
  const left = { id: 1, createdAt: "2026-12-23T01:02:03Z", expires_at: 1766000000, trace: "0b8f3c3e-7b0d-4c0a-9a55-0f0c5a4b1d11", total: 3 };
  const right = { id: 2, createdAt: "2026-12-23T01:02:09Z", expires_at: 1766000500, trace: "3b8f3c3e-7b0d-4c0a-9a55-0f0c5a4b1d99", total: 4 };
  assert.equal(compare(left, right).summary.changes, 5);
  assert.deepEqual(changed(compare(left, right, { volatile: true })).filter(([type]) => type === "change"), [["change", '"total": 3', '"total": 4']]);
  assert.equal(compare({ id: 1 }, { id: null }, { volatile: true }).summary.changes, 1);
  for (const [name, value] of [["paid", 3], ["valid", "yes"], ["format", "date"], ["isAt", true], ["updateDate", "someday"]])
    assert.equal(changesEveryTime(name, value), false, name);
  // Items whose only difference is the id line up instead of showing as removed and added.
  assert.equal(compare([{ id: 1, n: "a" }, { id: 2, n: "b" }], [{ id: 5, n: "b" }], { volatile: true }).summary.changes, 1);
});

test("text that is not JSON is compared by line", () => {
  const diff = compare("<h1>A</h1>\n<p>same</p>\n<p>one</p>", "<h1>B</h1>\n<p>same</p>\n<p>one</p>\n<p>two</p>");
  assert.deepEqual(diff.summary, { json: false, changes: 2, skipped: 0, total: 4 });
  assert.equal(compare("at 2026-12-23 10:00:00 ok", "at 2026-12-23 10:00:07 ok", { volatile: true }).summary.changes, 0);
  assert.equal(compare('{"a":1}', "<p>error</p>").json, false);
});

test("header names ignore case, and changing ones can be left out", () => {
  const left = { "Content-Type": "application/json", Date: "a", "X-Request-Id": "1", "X-Old": "1" };
  const right = { "content-type": "application/json", date: "b", "x-request-id": "2", "x-new": "1" };
  const types = (options) => Object.fromEntries(diffHeaders(left, right, options).map(({ name, type }) => [name, type]));
  assert.deepEqual(types(), { "content-type": "same", date: "change", "x-new": "add", "x-old": "remove", "x-request-id": "change" });
  assert.deepEqual(types({ volatile: true, headers: ["x-old"] }), { "content-type": "same", date: "skip", "x-new": "add", "x-old": "skip", "x-request-id": "skip" });
});

test("only the changes are listed, with where they are and what was left between", () => {
  const body = (last) => ({ user: { name: "A", list: Array.from({ length: 50 }, (_, i) => i), last }, tail: Array.from({ length: 50 }, (_, i) => i) });
  const diff = compare(body(1), body(2));
  const lines = diff.page(0, 100).map((item) => item.gap ? item.gap.to - item.gap.from : text(item.l));
  assert.deepEqual(lines, ["{", '"user": {', 51, '49', "]", '"last": 1', "}", '"tail": [', 52]);
  const { gap } = diff.page(2, 1)[0];
  assert.equal(diff.lines(gap.from, gap.to).length, 51);
  assert.equal(compare(body(1), body(2), { all: true }).summary.total, diff.rows.length);
});

test("a very long line is cut around the change", () => {
  const long = (word) => JSON.stringify({ a: "x".repeat(50_000) + word + "y".repeat(50_000) });
  const [row] = compare(long("one"), long("two")).lines(1, 2);
  assert.ok(text(row.l).length < 2100);
  assert.equal(row.l.changed, "one");
});

test("lining up keeps the longest common order", () => {
  for (let round = 0; round < 300; round++) {
    const list = () => Array.from({ length: Math.floor(Math.random() * 12) }, () => Math.floor(Math.random() * 4));
    const a = list(), b = list(), pairs = align(a, b);
    pairs.forEach(([x, y], i) => {
      assert.equal(a[x], b[y]);
      if (i) assert.ok(x > pairs[i - 1][0] && y > pairs[i - 1][1]);
    });
    const best = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      best[i][j] = a[i - 1] === b[j - 1] ? best[i - 1][j - 1] + 1 : Math.max(best[i - 1][j], best[i][j - 1]);
    assert.equal(pairs.length, best[a.length][b.length]);
  }
});

test("10 MB bodies are compared in seconds, even when everything changed", () => {
  const items = (salt) => Array.from({ length: 60_000 }, (_, i) => ({ id: i, name: `user ${i}`, note: `${salt} ${i}`.padEnd(110, "."), tags: ["a", "b"] }));
  const left = JSON.stringify(items("one")), right = JSON.stringify(items("two"));
  assert.ok(left.length > 9_000_000, String(left.length));
  const started = performance.now();
  assert.equal(compare(left, right).summary.changes, 60_000);
  const lines = (salt) => Array.from({ length: 200_000 }, (_, i) => `${salt} line ${i} ${"-".repeat(30)}`).join("\n");
  assert.equal(compare(lines("one"), lines("two")).summary.changes, 200_000);
  const shuffled = (value) => Object.fromEntries(Object.entries(value).reverse());
  assert.equal(compare(left, JSON.stringify(items("one").map(shuffled))).summary.changes, 0);
  const took = performance.now() - started;
  assert.ok(took < 20_000, `${Math.round(took)} ms`);
});

test("values lost by reading JSON are not called the same", () => {
  assert.equal(compare('{"a":1,"a":2}', '{"a":3,"a":2}').summary.changes, 1, "a key given twice");
  assert.equal(compare('{"b":[{"x":":\\"","x":1}]}', '{"b":[{"x":":","x":1}]}').summary.changes, 1);
  assert.equal(compare('{"a":1e400}', '{"a":2e400}').summary.changes, 1, "too large");
  assert.equal(compare('{"a":1e-400}', '{"a":2e-400}').summary.changes, 1, "too small");
  assert.equal(compare('{"a":"x:y\\\\","b":0e999}', '{"b":0e999,"a":"x:y\\\\"}').summary.changes, 0, "colons in text are not keys");
});

test("different line endings are one change of their own", () => {
  const { summary } = compare("a\r\nb\r\nc", "a\nb\nc");
  assert.deepEqual([summary.changes, summary.endings], [1, 2]);
  assert.equal(compare("a\r\nb", "a\r\nb").summary.changes, 0);
});

test("bodies are the same only when their bytes are", () => {
  const image = (bodyHash) => ({ body: "\ufffdPNG\ufffd", bytes: 5, bodyHash });
  assert.equal(sameBody(image("1"), image("1")), true);
  assert.equal(sameBody(image("1"), image("2")), false);
  assert.equal(sameBody(image(undefined), image(undefined)), null, "a record of an older version");
  assert.equal(sameBody({ body: "a", bytes: 1 }, { body: "a", bytes: 1 }), true);
  assert.equal(sameBody({ body: "\ufffd", bytes: 3, bodyHash: "" }, { body: "\ufffd", bytes: 3, bodyHash: "" }), true, "the server sent this character");
  const cut = (more) => ({ body: "aaaa", bytes: 9, bodyTruncated: true, ...more });
  assert.equal(sameBody(cut(), { body: "aaaabbbbb", bytes: 9 }), null);
  assert.equal(sameBody(cut(), { body: "aaxxbbbbb", bytes: 9 }), false);
  assert.equal(sameBody(cut({ bytes: 8 }), { body: "aaaabbbbb", bytes: 9 }), false);
  assert.equal(sameBody(cut({ bodyHash: "1" }), { body: "aaaabbbbb", bytes: 9, bodyHash: "1" }), true);
});
