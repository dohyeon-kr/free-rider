"use strict";

// One run in its own thread: a busy window does not move the moments of sending, and
// a thousand answers do not stop the window. Main prepares the requests and asks for results.
const { parentPort, workerData } = require("node:worker_threads");
const tls = require("node:tls");
const { setLanguage } = require("../../i18n.mjs");
const { createStore } = require("./store.cjs");
const { createWire } = require("./wire.cjs");
const { tokenMask } = require("../mcp/redact.cjs");

const { mode, concurrency, whole, language, timeoutMs, tokens = [] } = workerData, EVERY_MS = 80;
setLanguage(language);

const store = createStore({ mask: tokens.length ? tokenMask(tokens) : null }), items = [], queue = [];
let rows = {}, samples = [], connections = null, timer = null, waiting = [], last = false, stopped = false, started = false;
let origin = 0; // The first moment of sending; every other time counts from it.

function flush() {
  clearTimeout(timer);
  timer = null;
  if (!Object.keys(rows).length && !samples.length && connections === null) return;
  parentPort.postMessage({ type: "progress", rows, samples, ...(connections === null ? {} : { connections }) });
  rows = {};
  samples = [];
  connections = null;
}
const later = () => { timer ||= setTimeout(flush, EVERY_MS); };
const change = (index, part) => { rows[index] = { ...rows[index], ...part }; later(); };

const wire = createWire({
  whole,
  ...(timeoutMs ? { timeoutMs } : {}),
  // What this computer trusts, such as the certificate of a company or of mkcert.
  ca: () => [...tls.getCACertificates("default"), ...tls.getCACertificates("system")],
  on: {
    connected(count) { connections = count; later(); },
    sent(index, at) {
      origin ||= at;
      change(index, { state: "sent", sentAt: at - origin });
      if (mode === "steady") parentPort.postMessage({ type: "sent", index });
    },
    done(index, answer) {
      const { row, sample } = store.answered(index, answer);
      if (sample) samples.push(sample);
      change(index, { state: "done", ...row });
      if (whole) parentPort.postMessage({ type: "answer", index, response: { status: answer.status, statusText: answer.statusText,
        headers: answer.headers, setCookies: answer.setCookies, bytes: answer.bytes, body: answer.body.toString("utf8") } });
    },
    failed(index, error, wasSent) {
      const state = wasSent ? "lost" : stopped ? "unsent" : "failed";
      store.note(index, { error });
      change(index, { state, error: state === "unsent" ? "" : error });
      if (mode === "steady" && !wasSent) parentPort.postMessage({ type: "sent", index }); // Its place is free again.
    },
  },
});

const next = () => {
  if (stopped) return null;
  if (queue.length) return queue.shift();
  return last ? null : new Promise((resolve) => waiting.push(resolve));
};
const wake = () => { while (waiting.length && (stopped || queue.length || last)) waiting.shift()(stopped ? null : queue.shift() || null); };

async function run(work) {
  started = true;
  let spans = [];
  try { spans = await work() || []; } catch (error) {
    parentPort.postMessage({ type: "failed", error: String(error?.stack || error) });
    wire.stop(); // Each that is under way says that it got no answer.
  }
  wire.close();
  flush();
  parentPort.postMessage({ type: "over", stopped, protocol: wire.info.protocol, connections: wire.info.connections, oneWrite: wire.info.oneWrite && wire.info.connections === 1,
    // How many were under way at most, when the server left no room for as many as were asked for.
    atMost: wire.info.short && wire.info.most && wire.info.most < concurrency ? wire.info.most : 0,
    // How few it became when connections ended and the server took no new ones, or null.
    droppedTo: wire.info.least < Math.min(wire.info.most, concurrency) ? wire.info.least : null,
    // HTTP/2 writes everything together, so the rows do not show how long that took.
    written: spans.length ? Math.max(...spans.map(({ first, last: end }) => end - first)) : 0 });
}

parentPort.on("message", ({ type, item, index, note, id }) => {
  if (type === "add") {
    item.body = Buffer.from(item.body);
    store.sending(item);
    if (mode === "race") items.push(item);
    else {
      queue.push(item);
      wake();
      if (!started) run(() => wire.steady(async () => next(), concurrency));
    }
  } else if (type === "go") {
    last = true;
    if (mode === "race") run(() => wire.race(items));
    else if (started) wake();
    else run(async () => {});
  } else if (type === "stop") {
    stopped = true;
    wire.stop();
    wake();
    if (!started) run(async () => {});
  } else if (type === "note") store.note(index, note);
  else if (type === "read") parentPort.postMessage({ type: "read", id, value: store.read(index) });
});
parentPort.postMessage({ type: "ready" }); // Before this it sent nothing.
