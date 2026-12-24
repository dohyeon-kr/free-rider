// The thread that sends cannot start, or is gone in the middle: the run ends, and says what is not known.
const threads = require("node:worker_threads");
const Real = threads.Worker, made = [];
let missing = false;
threads.Worker = class extends Real {
  constructor(file, options) {
    const sends = /concurrent.worker\.cjs$/.test(String(file));
    super(sends && missing ? file + ".missing" : file, options);
    if (sends) made.push(this);
  }
};
const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize } = require("../src/modules/concurrent/results.mjs");
const { config, open, pause, shop } = require("./concurrent-fixture.cjs");
const { until } = require("./until.cjs");

const LIMIT = 20_000, expect = { target: "2xx", op: "exactly", count: 1 };
const count = (rows, state) => rows.filter((row) => row.state === state).length;
async function ended(concurrent, id) {
  const result = await concurrent.wait(id, LIMIT);
  assert.equal(concurrent.busy(), false, "the run is over, and the next one can start");
  assert.equal(result.phase, "failed");
  assert.match(result.error, /보내던 작업이 갑자기 끝나서/);
  assert.equal(count(result.rows, "sent") + count(result.rows, "waiting"), 0, "nothing is left as if it were under way");
  return result;
}

for (const [mode, total] of [["steady", 100], ["race", 5]])
  test(`${mode}: a thread that cannot start ends the run, and nothing was sent`, async (t) => {
    t.mock.method(console, "error", () => {});
    const server = await shop(t), { concurrent } = open(t);
    missing = true;
    t.after(() => { missing = false; });
    const { id } = await concurrent.start((await concurrent.plan(config(server.url, { options: { mode, concurrency: 5, total } }))).id);
    const { rows } = await ended(concurrent, id);
    assert.equal(count(rows, "unsent"), rows.length);
    assert.equal(server.seen.length, 0);
  });

test("steady: a thread that is gone in the middle leaves what it had as not known", async (t) => {
  const server = await shop(t, { answer: async (_req, res) => { await pause(20); res.end("ok"); } }), { concurrent } = open(t);
  const { id } = await concurrent.start((await concurrent.plan(config(server.url, { options: { mode: "steady", concurrency: 5, total: 1000, expect } }))).id);
  await until(() => server.seen.length >= 50, "50 requests at the server");
  await made.at(-1).terminate(); // Ends without an error.
  const { rows } = await ended(concurrent, id);
  await pause(100);
  assert.ok(count(rows, "done") + count(rows, "lost") >= server.seen.length, "no request that arrived is called unsent");
  assert.ok(count(rows, "lost") >= 1 && count(rows, "unsent") > 900);
  assert.ok(rows.filter(({ state }) => state === "lost").every(({ error }) => /갑자기 끝나서/.test(error)));
});

test("race: a thread that is gone while it waits for answers leaves all of them as not known", async (t) => {
  const server = await shop(t, { answer: () => {} }), { concurrent } = open(t);
  const { id } = await concurrent.start((await concurrent.plan(config(server.url, { options: { mode: "race", concurrency: 5, expect } }))).id);
  await until(() => server.seen.length === 5, "5 requests at the server");
  await made.at(-1).terminate();
  const { rows } = await ended(concurrent, id);
  assert.equal(count(rows, "lost"), 5);
  assert.equal(summarize(rows, { expect }).verdict.result, "unknown");
});
