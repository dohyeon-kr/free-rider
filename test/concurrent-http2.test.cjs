// Answers over HTTP/2: whole ones count however soon the stream closes, and cut ones never do.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { summarize } = require("../src/modules/concurrent/results.mjs");
const { byHand, frames, items, overWire, shop2, steadily } = require("./concurrent-fixture.cjs");

const TEXT = JSON.stringify({ items: Array.from({ length: 60 }, (_, id) => ({ id, name: "item " + id })) });
const PACKED = { gzip: zlib.gzipSync(TEXT), br: zlib.brotliCompressSync(TEXT), deflate: zlib.deflateSync(TEXT), "": Buffer.from(TEXT) };

for (const encoding of Object.keys(PACKED)) {
  const name = encoding || "plain";
  // Like nginx: the headers, the body and the end leave in one write.
  const answer = (id) => Buffer.concat([frames.headers(id, { encoding }), frames.data(id, PACKED[encoding], true)]);
  test(`HTTP/2: a hundred ${name} answers at one moment are all counted`, async (t) => {
    const server = await byHand(t, answer);
    const { done, failed } = await overWire(t, server, (wire) => wire.race(items(server.url, 100)), { whole: true });
    assert.deepEqual([server.seen.length, done.size, failed.size], [100, 100, 0], [...failed.values()][0]?.error);
    assert.ok([...done.values()].every(({ body }) => String(body) === TEXT));
  });
  test(`HTTP/2: a thousand ${name} answers one after the other are all counted`, async (t) => {
    const server = await byHand(t, answer);
    const { done, failed } = await overWire(t, server, steadily(items(server.url, 1000), 20));
    assert.deepEqual([server.seen.length, done.size, failed.size], [1000, 1000, 0], [...failed.values()][0]?.error);
    assert.equal(new Set([...done.values()].map(({ hash }) => hash)).size, 1);
  });
}

test("HTTP/2: Node's own server with compressed answers", async (t) => {
  const server = await shop2(t, { answer: (stream, _headers, number) => {
    const encoding = ["gzip", "br"][number % 2];
    stream.respond({ ":status": 200, "content-encoding": encoding });
    stream.end(PACKED[encoding]);
  } });
  assert.equal((await overWire(t, server, (wire) => wire.race(items(server.url, 50)))).done.size, 50);
  assert.equal((await overWire(t, server, steadily(items(server.url, 200), 10))).done.size, 200);
});

// The first gets 200 and is cut in the middle; the others get 409. Had it been counted,
// "exactly one success" would pass although nobody knows what the server did.
const later = (...steps) => (socket) => steps.forEach((step, at) => setTimeout(() => socket.destroyed || step(socket), at * 20));
const half = (id, encoding) => frames.data(id, encoding ? PACKED[encoding].subarray(0, 60) : "half");
const cuts = {
  "RST_STREAM INTERNAL_ERROR": (id, half) => later((s) => s.write(half), (s) => s.write(frames.reset(id, 2))),
  "RST_STREAM CANCEL": (id, half) => later((s) => s.write(half), (s) => s.write(frames.reset(id, 8))),
  "RST_STREAM NO_ERROR": (id, half) => later((s) => s.write(half), (s) => s.write(frames.reset(id, 0))),
  "the body and RST_STREAM in one write": (id, half) => (s) => s.write(Buffer.concat([half, frames.reset(id, 2)])),
  "the body and RST_STREAM NO_ERROR in one write": (id, half) => (s) => s.write(Buffer.concat([half, frames.reset(id, 0)])),
  "RST_STREAM NO_ERROR before any body": (id) => (s) => s.write(frames.reset(id, 0)),
  "the end of the connection": (_id, half) => later((s) => s.write(half), () => {}, (s) => s.end()),
  "GOAWAY and the end of the connection": (_id, half) => later((s) => s.write(half), () => {}, (s) => s.end(frames.goaway())),
};
const judged = async (t, server) => {
  const expect = { target: "2xx", op: "exactly", count: 1 };
  const { done, failed } = await overWire(t, server, (wire) => wire.race(items(server.url, 10)));
  const rows = Array.from({ length: 10 }, (_, index) => done.has(index)
    ? { index, state: "done", sentAt: 0, elapsed: 1, status: done.get(index).status, exact: 0, loose: 0 }
    : { index, state: failed.get(index).wasSent ? "lost" : "failed", sentAt: 0, elapsed: null });
  const { verdict, lost, statuses } = summarize(rows, { expect, over: true });
  return { verdict: verdict.result, lost, statuses };
};
for (const encoding of ["", "gzip"])
  for (const [name, cut] of Object.entries(cuts))
    test(`HTTP/2: an answer cut by ${name} is unknown${encoding && ", compressed as well"}`, async (t) => {
      const server = await byHand(t, (id, number) => number > 1 ? frames.headers(id, { status: 409, end: true })
        : (socket) => { socket.write(frames.headers(id, { encoding })); cut(id, half(id, encoding))(socket); });
      assert.deepEqual(await judged(t, server), { verdict: "unknown", lost: 1, statuses: [{ status: 409, count: 9 }] });
    });

test("HTTP/2: a whole answer counts, also when the connection ends or the stream is reset right after it", async (t) => {
  for (const after of [() => "", (id) => frames.reset(id, 0), () => frames.goaway()])
    for (const encoding of ["", "gzip"]) {
      let left = 10;
      const server = await byHand(t, (id, number) => (socket) => {
        socket.write(number > 1 ? frames.headers(id, { status: 409, end: true })
          : Buffer.concat([frames.headers(id, { encoding }), frames.data(id, PACKED[encoding], true), Buffer.from(after(id))]));
        if (!--left && String(after) === "() => frames.goaway()") socket.end();
      });
      assert.deepEqual(await judged(t, server), { verdict: "pass", lost: 0, statuses: [{ status: 409, count: 9 }, { status: 200, count: 1 }] });
    }
});

test("an answer without a body may say that it is compressed", async (t) => {
  const server = await byHand(t, (id) => frames.headers(id, { encoding: "gzip", length: 120, end: true }));
  const { done, failed } = await overWire(t, server, (wire) => wire.race(items(server.url, 5, "", { method: "HEAD" })));
  assert.deepEqual([done.size, failed.size, done.get(0)?.bytes], [5, 0, 0]);
});

test("a small answer that decodes to more than the limit is given up at the limit", async (t) => {
  const bomb = zlib.gzipSync(Buffer.alloc(100 * 1024 * 1024));
  const server = await shop2(t, { answer: (stream) => { stream.respond({ ":status": 200, "content-encoding": "gzip" }); stream.end(bomb); } });
  const { done, failed } = await overWire(t, server, (wire) => wire.race(items(server.url, 3)));
  assert.equal(done.size, 0);
  assert.ok([...failed.values()].every(({ error, wasSent }) => wasSent && /10MB/.test(error)), [...failed.values()][0]?.error);
});

test("a header HTTP/2 forbids sends nothing and says which one", async (t) => {
  for (const [name, value] of [["TE", "gzip"], ["HTTP2-Settings", "AAMAAABkAAQAAP__"]]) {
    const server = await shop2(t), headers = { [name]: value }, wanted = new RegExp(`HTTP/2.*${name}`);
    const all = await overWire(t, server, (wire) => wire.race(items(server.url, 5).map((item) => item.index === 3 ? { ...item, headers } : item)));
    assert.equal(all.failed.size, 5, "all at once means all or none");
    assert.ok([...all.failed.values()].every(({ error, wasSent }) => !wasSent && wanted.test(error)), JSON.stringify([...all.failed.values()][0]));
    const list = items(server.url, 5).map((item) => item.index === 3 ? { ...item, headers } : item);
    const some = await overWire(t, server, steadily(list, 2));
    assert.deepEqual([some.done.size, [...some.failed.keys()]], [4, [3]]);
    assert.match(some.failed.get(3).error, wanted);
    assert.equal(server.seen.length, 4);
  }
  const server = await shop2(t);
  assert.equal((await overWire(t, server, (wire) => wire.race(items(server.url, 2, "", { headers: { TE: "trailers" } })))).done.size, 2);
});
