import test from "node:test";
import assert from "node:assert/strict";
import { parseRows, readRows } from "../src/modules/concurrent/data.mjs";
import { isLocal, readOptions, valuesFor } from "../src/modules/concurrent/options.mjs";
import { judge, summarize } from "../src/modules/concurrent/results.mjs";

test("CSV gives a line to each request", () => {
  assert.deepEqual(parseRows('email,token\na@x.test,"one, two"\r\n\nb@x.test,"say ""hi""\nagain"\nc@x.test'), [
    { email: "a@x.test", token: "one, two" }, { email: "b@x.test", token: 'say "hi"\nagain' }, { email: "c@x.test", token: "" }]);
  assert.deepEqual(parseRows("\uFEFFid\tname\n1\tKim, J"), [{ id: "1", name: "Kim, J" }], "cells copied from a spreadsheet");
  assert.deepEqual(parseRows("  \n"), []);
});
test("a JSON list gives an object to each request", () => {
  assert.deepEqual(parseRows('[{"id": 7, "on": true, "none": null, "tags": ["a"]}]'), [{ id: "7", on: "true", none: "", tags: '["a"]' }]);
  assert.deepEqual(parseRows('{"id": 1}'), [{ id: "1" }]);
});
test("numbers of a JSON list go out as they were written", () => {
  const [row] = parseRows('[{"id":9007199254740993,"price":1.10,"big":1e400,"small":-0,"in":{"ids":[12345678901234567890,2],"rate":2.0,"name":"kim"},"yes":true,"none":null}]');
  assert.deepEqual(row, { id: "9007199254740993", price: "1.10", big: "1e400", small: "-0", in: '{"ids":[12345678901234567890,2],"rate":2.0,"name":"kim"}', yes: "true", none: "" });
  assert.throws(() => parseRows("[5]"), /1번째/);
  assert.throws(() => parseRows('[{"id":}]'), /JSON 목록을 읽지 못했어요/);
});
test("a number that already lost its last digits is refused", () => {
  assert.throws(() => readRows([{ ok: 1 }, { id: JSON.parse("9007199254740993") }]), /2번째.*id.*따옴표/s);
  assert.throws(() => readRows([{ in: { ids: [JSON.parse("12345678901234567890")] } }]), /따옴표/);
  assert.deepEqual(readRows([{ a: 1.5, b: 9007199254740991 }]), [{ a: "1.5", b: "9007199254740991" }]);
});

test("a list that cannot be used says where", () => {
  for (const [text, says] of [["a,b\n1,2,3", /2번째 줄/], ["a,a\n1,2", /같은 이름/], ["a,,c\n1,2,3", /빈 이름/], ["token", /값이 없어요/], ['a\n"open', /2번째 줄의 큰따옴표/],
    ["[1]", /1번째/], ["[{]", /읽지 못했어요/], ['[{"a}b": 1}]', /변수로 쓸 수 없어요/], ['[{"__proto__": 1}]', /변수로 쓸 수 없어요/]])
    assert.throws(() => parseRows(text), says, text);
  assert.throws(() => readRows(Array(1001).fill({})), /1000줄/);
});

test("numbers outside the limits are refused", () => {
  assert.deepEqual(readOptions(), { mode: "race", concurrency: 10, total: 10, expect: null });
  assert.deepEqual(readOptions({ mode: "steady", concurrency: 20, total: 5 }), { mode: "steady", concurrency: 5, total: 5, expect: null });
  for (const bad of [{ concurrency: 0 }, { concurrency: 101 }, { concurrency: "ten" }, { concurrency: 1.5 }, { mode: "steady", total: 1001 }, { mode: "other" },
    { expect: { target: "2xx", count: -1 } }, { expect: { target: "900", count: 1 } }, { expect: { target: "2xx", count: 1, op: "about" } }]) assert.throws(() => readOptions(bad), JSON.stringify(bad));
  assert.deepEqual(readOptions({ concurrency: "3", expect: { target: 409, count: "2", op: "atLeast" } }).expect, { target: "409", op: "atLeast", count: 2 });
});
test("a short list starts over, and the number starts at 1", () => {
  assert.deepEqual(valuesFor(2, [{ a: "x" }, { a: "y" }]), { $index: "3", a: "x" });
});
test("this computer is known by its names", () => {
  for (const url of ["http://localhost:3000/a", "http://api.localhost", "http://127.0.0.1", "http://127.8.9.1", "https://[::1]:8443", "http://0.0.0.0:80"]) assert.equal(isLocal(url), true, url);
  for (const url of ["https://example.com", "http://localhost.example.com", "http://192.168.0.2", "http://127.0.0.1.example.com", "nonsense"]) assert.equal(isLocal(url), false, url);
});

const row = (index, more) => ({ index, state: "done", status: 200, sentAt: index / 10, elapsed: 10 + index, bytes: 2, exact: 0, loose: 0, error: "", scriptError: "", ...more });

test("the middle, the 95th percent, the slowest and the spread", () => {
  const rows = Array.from({ length: 20 }, (_, index) => row(index));
  const { median, p95, slowest, spread } = summarize(rows);
  assert.deepEqual([median, p95, slowest, Number(spread.toFixed(3))], [19.5, 28, { index: 19, elapsed: 29 }, 1.9]);
  const none = summarize([row(0, { state: "unsent", sentAt: null, elapsed: null, status: 0 })]);
  assert.deepEqual([none.median, none.p95, none.slowest, none.spread, none.unsent], [null, null, null, null, 1]);
});
test("equal bodies with another status are another group", () => {
  const { bodies, statuses } = summarize([row(0), row(1, { exact: 1 }), row(2, { status: 409 }), row(3, { exact: 2 })]);
  assert.deepEqual(bodies.map(({ status, count, rows }) => [status, count, rows]), [[200, 3, [0, 1, 3]], [409, 1, [2]]]);
  assert.deepEqual(statuses, [{ status: 200, count: 3 }, { status: 409, count: 1 }]);
});

test("what was expected passes, fails, or stays open", () => {
  const ok = (count, rest = []) => [...Array.from({ length: count }, (_, index) => row(index, { exact: index })), ...rest];
  const expect = (target, op, count) => ({ target, op, count });
  const refused = row(8, { status: 409, exact: 99 }), lost = row(9, { state: "lost", status: 0 });
  assert.equal(judge(ok(1), null), null);
  assert.equal(judge(ok(1, [refused]), expect("2xx", "exactly", 1)).result, "pass");
  assert.equal(judge(ok(2), expect("2xx", "exactly", 1)).result, "fail");
  assert.equal(judge(ok(2, [lost]), expect("2xx", "exactly", 1)).result, "fail", "one more answer would not help");
  assert.equal(judge(ok(1, [lost]), expect("2xx", "exactly", 1)).result, "unknown", "it may have been handled");
  assert.equal(judge(ok(0, [lost]), expect("2xx", "exactly", 1)).result, "unknown");
  assert.equal(judge(ok(1, [lost]), expect("2xx", "atMost", 2)).result, "pass");
  assert.equal(judge(ok(2, [lost]), expect("2xx", "atMost", 2)).result, "unknown");
  assert.equal(judge(ok(2, [lost]), expect("2xx", "atLeast", 2)).result, "pass");
  assert.equal(judge(ok(1, [refused]), expect("409", "exactly", 1)).count, 1);
  assert.equal(judge(ok(1, [refused]), expect("4xx", "atLeast", 1)).result, "pass");
  assert.equal(judge([row(0), row(1), row(2, { exact: 5 })], expect("distinct", "exactly", 1)).count, 2, "a repeated answer to a repeated request is fine");
});
