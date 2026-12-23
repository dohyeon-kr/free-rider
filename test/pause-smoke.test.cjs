// How the smoke test tells a window that is stuck from a computer that has no time for it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { MOST, pauses } = require("../src/pause-smoke.cjs");

// One pause of `whole` ms. thread, others: processor time of the window's thread and of the
// thread next to it. done: how much of what that one could do in the time it got done, 0 to 1.
function judged({ whole, thread, others, done }) {
  const from = 1000, to = from + whole, unit = 2;
  const work = done === null ? [] : Array.from({ length: Math.floor((whole - 60) / 8) }, (_, at) => [from + 60 + at * 8, from + 68 + at * 8, 4 * done]);
  const samples = [{ asked: 940, got: 950, thread: 10, others: 10 }, { asked: to + 5, got: to + 6, thread: 10 + thread, others: 10 + others }];
  const [{ own, whole: seen }] = pauses({ gaps: [[from, to]], work, unit, samples });
  assert.equal(seen, whole);
  return own;
}
const stuck = (pause) => judged(pause) >= MOST;

test("a window that works for two seconds is stuck, however busy the computer is", () => {
  assert.equal(stuck({ whole: 2000, thread: 1990, others: 1900, done: 1 }), true);
  assert.equal(stuck({ whole: 9000, thread: 2000, others: 1000, done: 1000 / 8940 }), true, "with a fifth of a processor");
  assert.equal(stuck({ whole: 1700, thread: 1690, others: 1600, done: 0.6 }), true, "two threads on one core");
});

test("a window that waits for two seconds without working is stuck", () => {
  assert.equal(stuck({ whole: 2000, thread: 5, others: 1900, done: 1 }), true);
});

test("a computer that stops, or has no time, does not make the window stuck", () => {
  assert.equal(stuck({ whole: 3000, thread: 2, others: 2, done: null }), false, "everything stopped");
  assert.equal(stuck({ whole: 2500, thread: 400, others: 500, done: 0.2 }), false, "a small piece of work took long");
  assert.equal(stuck({ whole: 2000, thread: 1950, others: 1900, done: 0.2 }), false, "a virtual machine counts what its host took away");
});

test("a pause is never longer than it was, and what happened outside of it does not count", () => {
  assert.equal(judged({ whole: 200, thread: 1800, others: 100, done: 1 }), 200);
  assert.deepEqual(pauses({ gaps: [], work: [], unit: 2, samples: [] }), []);
});
