// HTTP/2 servers that take fewer requests at once in one connection than are asked for.
// What counts is what the server got: "sent" says the same number, and stopping adds none.
const test = require("node:test");
const assert = require("node:assert/strict");
const { byHand, frames, items, overWire, pause, shop2, steadily } = require("./concurrent-fixture.cjs");
const { until } = require("./until.cjs");

const silent = () => {};
const limited = (maxConcurrentStreams, more = {}) => ({ settings: { maxConcurrentStreams }, ...more });
// Starts, and returns while it is under way.
async function under(t, server, work, options) {
  let running;
  const seen = await overWire(t, server, async (wire) => { running = work(wire); }, options);
  return { ...seen, over: running };
}

for (const limit of [1, 5, 100])
  for (const count of [10, 50, 100])
    for (const mode of ["steady", "race"])
      test(`${mode}: ${count} at once where a connection takes ${limit}, and stopping`, async (t) => {
        const server = await shop2(t, limited(limit, { answer: silent }));
        const list = items(server.url, mode === "steady" ? count * 2 : count, "x");
        const { wire, sent, done, failed, over } = await under(t, server, mode === "steady" ? steadily(list, count) : (wire) => wire.race(list));
        await until(() => server.seen.length >= count, `${count} requests at the server`);
        await pause(100);
        assert.deepEqual([server.seen.length, server.most(), sent.size], [count, count, count], "at the server, there at once, sent");
        assert.equal(server.connections(), Math.ceil(count / limit), "no more connections than it takes");
        wire.stop();
        await over;
        await pause(100);
        assert.equal(server.seen.length, count, "stopping lets nothing more out");
        assert.deepEqual([done.size, failed.size, [...failed.values()].filter(({ wasSent }) => wasSent).length], [0, count, count]);
      });

const numbers = (server) => server.seen.map(({ headers }) => headers[":path"]);
const onceEach = (server) => assert.equal(new Set(numbers(server)).size, server.seen.length, "nothing went out twice");
const wereSent = (failed) => [...failed.values()].filter(({ wasSent }) => wasSent).length;
const respond = (stream) => { if (!stream.destroyed) { stream.respond({ ":status": 200 }); stream.end("ok"); } };

test("a thousand go through connections that take five, and connections are used again", async (t) => {
  const server = await shop2(t, limited(5, { waitMs: 5 }));
  const { done, sent, wire } = await overWire(t, server, steadily(items(server.url, 1000), 50));
  assert.deepEqual([server.seen.length, done.size, sent.size, server.most(), server.connections()], [1000, 1000, 1000, 50, 10]);
  assert.equal(wire.info.short, false);
  onceEach(server);
});

test("a server that never answers: each is given up after the time, and the next takes its place", async (t) => {
  const server = await shop2(t, limited(5, { answer: silent }));
  const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 40), 20), { timeoutMs: 200 });
  assert.deepEqual([server.seen.length, sent.size, wereSent(failed), done.size], [40, 40, 40, 0]);
  assert.equal(server.connections(), 4);
  onceEach(server);
});

test("GOAWAY: what is under way is finished, the rest goes over new connections, and nothing twice", async (t) => {
  let count = 0;
  const server = await shop2(t, limited(5, { answer: async (stream) => {
    if (++count % 7 === 0) stream.session.goaway(0, 2 ** 31 - 1); // It will answer all it has.
    await pause(10);
    respond(stream);
  } }));
  const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 200), 20), { timeoutMs: 1500 });
  // One that crossed the GOAWAY may have left, but Node's server never answers it.
  assert.deepEqual([done.size + failed.size, sent.size, done.size], [200, done.size + wereSent(failed), server.seen.length]);
  assert.ok(server.seen.length > 150, `${server.seen.length} at the server`);
  assert.ok(server.connections() <= 4 + Math.ceil(200 / 7), `${server.connections()} connections`);
  onceEach(server);
});

// This one counts what is on the wire, also what a server would leave out after its GOAWAY.
for (const [name, last] of [["all of them", () => undefined], ["only the ones so far", (id) => id]])
  test(`GOAWAY that will answer ${name}: as many left as are called sent`, async (t) => {
    const server = await byHand(t, (id, number) => (socket) => {
      if (number % 9 === 0) socket.write(frames.goaway(last(id)));
      setTimeout(() => { if (!socket.destroyed) socket.write(frames.headers(id, { end: true })); }, 5);
    }, { limit: 5 });
    const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 200), 20));
    assert.equal(done.size + failed.size, 200);
    assert.deepEqual([sent.size, done.size + wereSent(failed)], [server.seen.length, server.seen.length]);
    // One that was made when the GOAWAY came stayed here, and is not made again.
    if (name === "all of them") assert.ok(wereSent(failed) === 0 && done.size > 150, `${done.size} answered`);
  });

test("a connection that ends with requests on it loses those, and they are not sent again", async (t) => {
  let count = 0;
  const server = await shop2(t, limited(5, { answer: async (stream) => {
    if (++count === 8) { const { session } = stream; session.goaway(2, 0); session.destroy(); return; }
    await pause(20);
    respond(stream);
  } }));
  const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 100), 20));
  assert.equal(done.size + failed.size, 100);
  assert.ok(failed.size >= 1 && failed.size <= 5, `${failed.size} lost`);
  assert.equal(wereSent(failed), sent.size - done.size);
  assert.ok(sent.size >= server.seen.length);
  onceEach(server);
});

test("a server that ends every connection at once is not asked forever", async (t) => {
  const server = await shop2(t, limited(5, { greet: (session) => session.goaway(0) }));
  const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 100), 20));
  assert.deepEqual([server.seen.length, sent.size, done.size, failed.size], [0, 0, 0, 100]);
  assert.ok(server.connections() <= 100, `${server.connections()} connections`);
});

test("a server that takes no more connections gets what fits, and the run says that it was fewer", async (t) => {
  const server = await shop2(t, limited(5, { mostConnections: 3 }));
  const { done, sent, wire } = await overWire(t, server, steadily(items(server.url, 200), 50));
  assert.deepEqual([server.seen.length, sent.size, done.size, server.most()], [200, 200, 200, 15]);
  assert.deepEqual([wire.info.short, wire.info.most], [true, 15]);
  assert.equal(server.asked(), 10, "it is asked once for what is missing, and not again");
  onceEach(server);
});

test("race: requests without a connection are not sent, and the others go together", async (t) => {
  const server = await shop2(t, limited(5, { mostConnections: 3 }));
  const { done, sent, failed } = await overWire(t, server, (wire) => wire.race(items(server.url, 50)));
  assert.deepEqual([server.seen.length, sent.size, done.size, failed.size, wereSent(failed)], [15, 15, 15, 35, 0]);
  assert.equal(server.asked(), 10);
});

test("a limit that changes while requests go out", async (t) => {
  for (const [from, to] of [[20, 3], [3, 20]]) {
    const server = await shop2(t, limited(from, { greet: (session) => setTimeout(() => session.destroyed || session.settings({ maxConcurrentStreams: to }), 60) }));
    const { done, sent, failed } = await overWire(t, server, steadily(items(server.url, 300), 20));
    // When it takes fewer from now on, it refuses those that were on their way at that moment.
    assert.deepEqual([sent.size, done.size, wereSent(failed)], [300, server.seen.length, 300 - server.seen.length]);
    assert.ok(server.seen.length >= (to > from ? 300 : 200), `${server.seen.length} at the server`);
    assert.ok(server.connections() <= 20, `${server.connections()} connections`);
    onceEach(server);
  }
});

test("race: what the server does not take at that moment is not sent, and not called sent", async (t) => {
  const lower = await shop2(t, limited(50, { answer: silent, greet: (session) => setTimeout(() => session.settings({ maxConcurrentStreams: 4 }), 30) }));
  const { sent, failed } = await overWire(t, lower, (wire) => wire.race(items(lower.url, 10)), { timeoutMs: 300 });
  assert.deepEqual([lower.seen.length, sent.size, wereSent(failed), failed.size], [4, 4, 4, 10]);
  assert.match([...failed.values()].find(({ wasSent }) => !wasSent).error, /더 받지 않아서/);

  const gone = await shop2(t, limited(50, { greet: (session) => setTimeout(() => session.goaway(0), 30) }));
  const none = await overWire(t, gone, (wire) => wire.race(items(gone.url, 10)));
  assert.deepEqual([gone.seen.length, none.sent.size, none.failed.size], [0, 0, 10]);
});

test("a server that answers before it has the whole body does not keep the place", async (t) => {
  const server = await shop2(t, limited(1));
  server.early((stream) => { stream.pause(); respond(stream); });
  const { done, failed } = await overWire(t, server, steadily(items(server.url, 6, "x".repeat(3_000_000)), 2));
  assert.deepEqual([done.size, failed.size], [6, 0], [...failed.values()][0]?.error);
  assert.equal(server.connections(), 2);
});
