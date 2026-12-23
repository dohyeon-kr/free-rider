// HTTP/2 servers that take fewer requests at once in one connection than are asked for.
// What counts is what the server got: "sent" says the same number, and stopping adds none.
const test = require("node:test");
const assert = require("node:assert/strict");
const { apart, byHand, frames, items, overWire, pause, shop, shop2, steadily } = require("./concurrent-fixture.cjs");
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
  assert.deepEqual([wire.info.short, wire.info.least], [false, Infinity]);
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

/* ---- Stopping, giving up, and connections that end ---- */

const hello = (id) => (socket) => setTimeout(() => socket.destroyed || socket.write(frames.headers(id, { end: true })), 2);

// The server got what left just before the connections ended, and may act on it.
for (const limit of [5, 100])
  for (const mode of ["steady", "race"])
    test(`stopping at the moment of sending, ${mode}, ${limit} in a connection: what the server got is not called unsent`, async (t) => {
      const server = await apart(t, { limit, ms: 1 });
      let before = 0;
      for (let round = 0; round < 25; round++) {
        const list = items(server.url, mode === "steady" ? 400 : 50);
        const { wire, over, sent, done, failed } = await under(t, server, mode === "steady" ? steadily(list, 50) : (wire) => wire.race(list));
        await until(() => wire.info.connections === Math.ceil(50 / limit), "the connections");
        await pause(mode === "steady" ? round * 2 : 95 + round / 2);
        wire.stop();
        await over;
        await pause(30);
        const total = await server.seen(), got = total - before;
        before = total;
        assert.equal(sent.size, done.size + wereSent(failed));
        assert.ok(sent.size >= got, `${sent.size} sent, ${got} at the server`);
      }
      assert.ok(before > 0, "some were stopped after they left");
    });

test("requests that are given up while the server takes few: what it gets is not called unsent", async (t) => {
  // It answers right when they are given up, so places come free at that moment.
  await Promise.all([95, 98, 100, 101, 102, 103, 105, 110].map(async (waitMs) => {
    const server = await byHand(t, (id) => (socket) => setTimeout(() => socket.destroyed || socket.write(frames.headers(id, { end: true })), waitMs),
      { limit: 100, greet: (socket) => setImmediate(() => socket.write(frames.limit(2))) });
    const { sent, done, failed, wire } = await overWire(t, server, steadily(items(server.url, 60), 30), { timeoutMs: 100 });
    const atEnd = server.seen.length;
    assert.equal(done.size + failed.size, 60);
    assert.equal(sent.size, done.size + wereSent(failed));
    assert.ok(sent.size >= atEnd, `${sent.size} sent, ${atEnd} at the server`);
    for (const socket of server.sockets) if (!socket.destroyed) socket.write(frames.limit(100));
    await pause(50);
    assert.ok(sent.size >= server.seen.length, "nothing leaves later");
    wire.close();
  }));
});

test("a server that takes none from now on: the run still ends", async (t) => {
  const server = await byHand(t, hello, { limit: 5, greet: (socket) => setTimeout(() => socket.destroyed || socket.write(frames.limit(0)), 40) });
  const { over, wire, sent, done, failed } = await under(t, server, steadily(items(server.url, 3000), 20), { timeoutMs: 300 });
  let ended = false;
  void over.then(() => { ended = true; });
  await until(() => ended, "the end of the run", 15000);
  assert.equal(done.size + failed.size, 3000);
  assert.deepEqual([sent.size, done.size + wereSent(failed)], [server.seen.length, server.seen.length]);
  wire.close();
});

test("a server that takes none right after its greeting does not get one connection after the other", async (t) => {
  const server = await byHand(t, hello, { limit: 5, greet: (socket) => socket.write(frames.limit(0)) });
  const { wire, over, sent } = await under(t, server, steadily(items(server.url, 40), 20), { timeoutMs: 300 });
  await until(() => server.sockets.size, "a connection");
  await pause(1000);
  assert.ok(server.sockets.size <= 20, `${server.sockets.size} connections`);
  wire.stop();
  await over;
  assert.equal(sent.size, server.seen.length);
});

test("connections that end and cannot be replaced: the run says how few were left", async (t) => {
  const sessions = [];
  let count = 0;
  const server = await shop2(t, limited(5, { mostConnections: 10, greet: (session) => sessions.push(session), answer: async (stream) => {
    if (++count === 100) for (const session of sessions.slice(1)) session.goaway(0, 2 ** 31 - 1);
    await pause(10);
    respond(stream);
  } }));
  const { sent, done, failed, wire } = await overWire(t, server, steadily(items(server.url, 400), 50), { timeoutMs: 1500 });
  assert.equal(done.size + failed.size, 400);
  assert.equal(sent.size, done.size + wereSent(failed));
  assert.deepEqual([wire.info.short, wire.info.most, wire.info.least], [true, 50, 5]);
  onceEach(server);
});

for (const [name, connections, count] of [["one connection", 1, 5], ["ten connections", 10, 50]])
  test(`when ${name} ended and no other can be made, the rest is given up`, async (t) => {
    const sessions = [];
    let number = 0;
    const server = await shop2(t, limited(5, { mostConnections: connections, greet: (session) => sessions.push(session), answer: async (stream) => {
      if (++number === count) for (const session of sessions) session.goaway(0, 2 ** 31 - 1);
      await pause(10);
      respond(stream);
    } }));
    const { wire, over, sent, done, failed } = await under(t, server, steadily(items(server.url, 400), count), { timeoutMs: 1000 });
    let ended = false;
    void over.then(() => { ended = true; });
    await until(() => ended || server.asked() > 100, "the end of the run", 15000);
    wire.stop();
    assert.ok(ended && server.asked() <= connections + 3 * (connections + 1), `asked ${server.asked()} times`);
    assert.deepEqual([done.size + failed.size, sent.size], [400, done.size + wereSent(failed)]);
    onceEach(server);
  });

test("answers to bodies that are not read do not hold up the next requests where there is room", async (t) => {
  const server = await shop2(t, limited(100));
  server.early((stream) => { stream.pause(); respond(stream); });
  const start = performance.now();
  const { done, failed } = await overWire(t, server, steadily(items(server.url, 80, "x".repeat(300_000)), 10));
  assert.equal(done.size + failed.size, 80);
  assert.ok(performance.now() - start < 2500, `${Math.round(performance.now() - start)} ms`);
});

for (const [name, open] of [["HTTP/1.1", shop], ["HTTP/2", shop2]])
  test(`race over ${name}: stopped when all but the ends of long bodies is there, they count as sent`, async (t) => {
    const server = await open(t);
    const { wire, over, sent, failed } = await under(t, server, (wire) => wire.race(items(server.url, 3, "x".repeat(100_000))));
    await until(() => server.most() === 3, "the headers at the server");
    wire.stop();
    await over;
    assert.deepEqual([sent.size, failed.size, wereSent(failed)], [3, 3, 3]);
  });
