"use strict";

// Sends many requests at once. The app's usual fetch cannot: Chromium opens at most six
// connections to one HTTP/1.1 server, and lets equal GETs wait for each other.
//
// Everything at one moment ("race"), after what Burp Suite does:
// - The connections are there first, with TLS done. Then the ends of all requests go out together.
// - HTTP/1.1 needs a connection per request. The end of each is kept back and written one
//   after the other, so the moments differ by a few microseconds each.
// - HTTP/2 carries all of them in one connection. Frames made in one turn of the event
//   loop leave in one write, so they arrive together however the network behaves.
// A server may start on the headers alone, so they are not complete before that moment
// either, unless a long body has to be there first.
const http = require("node:http");
const http2 = require("node:http2");
const net = require("node:net");
const tls = require("node:tls");
const zlib = require("node:zlib");
const { createHash } = require("node:crypto");
const { requestError, TIMEOUT_MS } = require("../runner/errors.cjs");
const { tr } = require("../../i18n.mjs");

const CONNECT_MS = 10000, SETTLE_MS = 100, LINGER_MS = 1000;
const STARVED_MS = 3000, MOST_FAILURES = 3; // Waiting for a connection, and trying for one in vain.
const PACKET = 1400, FIRST_FLIGHT = 10 * PACKET; // What TCP sends before it waits for an answer.
const BODY_LIMIT = 10 * 1024 * 1024, KEPT_TEXT = 576 * 1024; // A little more than store.cjs shows.
const now = () => performance.now();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const turn = () => new Promise((resolve) => setImmediate(resolve));

const CERTIFICATES = {
  CERT_HAS_EXPIRED: "ERR_CERT_DATE_INVALID", CERT_NOT_YET_VALID: "ERR_CERT_DATE_INVALID",
  ERR_TLS_CERT_ALTNAME_INVALID: "ERR_CERT_COMMON_NAME_INVALID",
  DEPTH_ZERO_SELF_SIGNED_CERT: "ERR_CERT_AUTHORITY_INVALID", SELF_SIGNED_CERT_IN_CHAIN: "ERR_CERT_AUTHORITY_INVALID",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "ERR_CERT_AUTHORITY_INVALID", UNABLE_TO_GET_ISSUER_CERT: "ERR_CERT_AUTHORITY_INVALID",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "ERR_CERT_AUTHORITY_INVALID",
};
// The same words as for a request sent alone.
function explained(error, url) {
  if (error?.explained) return error.message;
  const cause = error?.errors?.[0] || error, code = String(cause?.code || "");
  const named = (name) => requestError(Error("net::" + name), { url }).message;
  if (CERTIFICATES[code]) return named(CERTIFICATES[code]);
  if (code === "ERR_INVALID_CHAR" || code === "ERR_INVALID_HTTP_TOKEN") return requestError(Error("invalid header value"), { url }).message;
  if (/^ERR_SSL_|^EPROTO$/.test(code)) return named("ERR_SSL_PROTOCOL_ERROR");
  if (/^(?:ERR_HTTP2_|EPIPE$|ERR_STREAM_)/.test(code)) return named("ERR_CONNECTION_CLOSED");
  if (/^HPE_/.test(code)) return named("ERR_INVALID_HTTP_RESPONSE");
  const known = Object.assign(Error(cause?.message || String(cause)), { name: cause?.name || "Error" });
  return requestError(Object.assign(known, code ? { cause: { code } } : {}), { url }).message;
}
const tooLong = () => Error(tr("응답이 10MB 제한을 넘었습니다."));
const noRoom = () => Object.assign(Error(tr("서버가 더 받지 않아서 보내지 못했어요.")), { explained: true });
const hungUp = () => Object.assign(Error("closed"), { code: "ECONNRESET" });
const timedOut = () => Object.assign(Error("timeout"), { name: "TimeoutError" });

const DECODERS = { gzip: zlib.createGunzip, "x-gzip": zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress,
  ...(zlib.createZstdDecompress ? { zstd: zlib.createZstdDecompress } : {}) };

// Reads a body without keeping more of it than is shown. `whole`: scripts need all of it.
// complete(): whether the server really ended it, asked at the end.
function readBody(stream, headers, { whole, complete = () => true }) {
  return new Promise((resolve, reject) => {
    const names = String(headers["content-encoding"] || "").toLowerCase().split(",").map((name) => name.trim()).filter((name) => name && name !== "identity");
    const hash = createHash("sha256"), chunks = [];
    let bytes = 0, kept = 0, received = 0, endedAt = 0, decoders = null;
    const fail = (error) => {
      stream.destroy();
      for (const decoder of decoders || []) decoder.destroy(); // A small body can decode to gigabytes.
      reject(error);
    };
    const take = (chunk) => {
      bytes += chunk.length;
      if (bytes > BODY_LIMIT) return fail(tooLong());
      hash.update(chunk);
      if (whole || kept < KEPT_TEXT) {
        const part = whole ? chunk : chunk.subarray(0, KEPT_TEXT - kept);
        chunks.push(part.length === chunk.length ? chunk : Buffer.from(part));
        kept += part.length;
      }
    };
    const finish = () => resolve({ body: Buffer.concat(chunks), bytes, hash: hash.digest("base64"), cut: bytes > kept, endedAt });
    // Only when there is something to decode: an answer to HEAD names an encoding and has no body.
    const decode = () => {
      decoders = names.reverse().map((name) => DECODERS[name]());
      for (const decoder of decoders) decoder.on("error", fail);
      decoders.reduce((from, to) => from.pipe(to)).on("data", take).on("end", finish);
    };
    const encoded = names.length > 0 && names.every((name) => DECODERS[name]);
    // Never paused: what waits in a stream is gone when its connection ends.
    stream.on("data", (chunk) => {
      if (!encoded) return take(chunk);
      received += chunk.length;
      if (received > BODY_LIMIT) return fail(tooLong());
      if (!decoders) decode();
      decoders[0].write(chunk);
    });
    stream.on("end", () => {
      endedAt = now();
      if (!complete()) fail(hungUp());
      else if (decoders) decoders[0].end();
      else finish();
    });
    stream.on("error", fail);
    stream.on("aborted", () => fail(hungUp()));
  });
}
const plainHeaders = (headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => name[0] !== ":")
  .map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : String(value)]));

// HTTP/2 has no place for these, so the request cannot be sent as it was written.
function checkHttp2(item) {
  for (const [name, value] of Object.entries(item.headers)) {
    const lower = name.toLowerCase();
    if (lower === "http2-settings" || (lower === "te" && String(value).trim().toLowerCase() !== "trailers"))
      throw Object.assign(Error(tr`이 서버와는 HTTP/2로 통신하는데, HTTP/2에서는 ${name} 헤더를 이 값으로 보낼 수 없어요. 헤더를 빼고 다시 보내요.`), { explained: true });
  }
}

const PER_CONNECTION = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "content-length", "host"]);
const headerNamed = (headers, wanted) => Object.entries(headers).find(([name]) => name.toLowerCase() === wanted)?.[1];
function headersFor(item, protocol) {
  const url = new URL(item.url), host = headerNamed(item.headers, "host") || url.host;
  const own = Object.fromEntries(Object.entries(item.headers).filter(([name]) => !PER_CONNECTION.has(name.toLowerCase())));
  const length = item.body.length || ["POST", "PUT", "PATCH"].includes(item.method) ? { "content-length": String(item.body.length) } : {};
  if (protocol === "h2")
    return { ":method": item.method, ":scheme": url.protocol.slice(0, -1), ":authority": host, ":path": url.pathname + url.search,
      ...Object.fromEntries(Object.entries(own).map(([name, value]) => [name.toLowerCase(), value])), ...length };
  return { Host: host, Connection: "keep-alive", ...own, ...(length["content-length"] ? { "Content-Length": length["content-length"] } : {}) };
}

// on: { connected(count), sent(index, at), done(index, answer), failed(index, message, wasSent) }
// ca: () => the certificates this computer trusts.
function createWire({ on, ca = () => undefined, whole = false, timeoutMs = TIMEOUT_MS }) {
  let stopped = false, connected = 0;
  const open = new Set(), running = new Map(), stopping = new Set();
  // short: a server refused connections. most: how many were under way at most. least: how
  // few could be when requests had to wait because there were not enough connections.
  const info = { protocol: "", connections: 0, oneWrite: false, short: false, most: 0, least: Infinity };
  let underWay = 0;
  let trusted;

  function connect(url) {
    const { protocol, hostname, port } = new URL(url), secure = protocol === "https:";
    const name = hostname.replace(/^\[|\]$/g, "");
    // Browsers know that these are this computer; not every system does.
    const target = { host: /\.localhost$/i.test(name) ? "localhost" : name, port: Number(port) || (secure ? 443 : 80), noDelay: true };
    return new Promise((resolve, reject) => {
      if (stopped) return reject(Error("stopped"));
      const socket = secure ? tls.connect({ ...target, ALPNProtocols: ["h2", "http/1.1"], ca: trusted ??= ca() || undefined,
        ...(net.isIP(name) ? {} : { servername: name }) }) : net.connect(target);
      open.add(socket);
      const timer = setTimeout(() => socket.destroy(Object.assign(Error("timeout"), { code: "ETIMEDOUT" })), CONNECT_MS);
      const settle = (run) => { clearTimeout(timer); run(); };
      socket.once("close", () => { open.delete(socket); settle(() => reject(hungUp())); });
      socket.once("error", (error) => settle(() => reject(error)));
      socket.on("error", () => {}); // The request on it says what happened.
      socket.once(secure ? "secureConnect" : "connect", () => settle(() => {
        info.connections += 1;
        info.protocol ||= socket.alpnProtocol === "h2" ? "HTTP/2" : "HTTP/1.1";
        on.connected?.(++connected);
        resolve(socket);
      }));
    });
  }
  const isH2 = (socket) => socket.alpnProtocol === "h2";

  // changed(): the server takes another number at once than it said before, or none any more.
  async function openSession(url, socket, changed = () => {}) {
    const session = http2.connect(new URL(url).origin, { createConnection: () => socket, settings: { enablePush: false, initialWindowSize: 1024 * 1024 } });
    session.on("error", () => {});
    session.socketBelow = socket;
    session.load = 0; // Requests that have a place in it, for steady().
    session.most = 0;
    session.cancels = 0; // See hasLeft().
    let ready = false;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(Object.assign(Error("timeout"), { code: "ETIMEDOUT" })); socket.destroy(); }, CONNECT_MS);
      session.on("remoteSettings", (settings) => {
        session.most = Math.min(settings.maxConcurrentStreams ?? 100, 100);
        // With 0 it takes none for now. It may say so, or goodbye, right after its greeting.
        setImmediate(() => { if (session.most && !session.closed && !session.destroyed) { clearTimeout(timer); resolve(); } });
        if (ready) changed();
      });
      session.once("close", () => { clearTimeout(timer); reject(hungUp()); if (ready) changed(); });
    });
    ready = true;
    session.setLocalWindowSize(16 * 1024 * 1024);
    return session;
  }

  // The HTTP/2 connections to one server, as many as `count` requests at once need and no
  // more. Beyond the limit of a server Node keeps a request back without a word, so each takes
  // a place here before it is made. When a connection cannot be opened, those that are there
  // have to do: no other is tried while they can carry requests. When none is left and new
  // ones fail one after the other, the rest is given up.
  async function openSessions(url, socket, count) {
    let sessions = [], waiting = [], opening = 0, limit = 1, refused = false, failures = 0, givenUp = null;
    const wake = (error) => { for (const go of waiting.splice(0)) go(error); };
    const add = async (socket) => {
      opening += 1;
      try {
        const session = await openSession(url, socket || await connect(url), () => wake());
        limit = session.most || limit;
        failures = 0;
        sessions.push(session);
        opening -= 1;
        wake();
      } catch (error) {
        opening -= 1;
        // Others can carry requests: their places come free again. Those that are still being
        // opened decide when they are done; nobody tries again before, or it would never end.
        const others = opening > 0 || able();
        if (others && !stopped) refused = info.short = true;
        if (!others && ++failures >= MOST_FAILURES) givenUp = error;
        if (!others) wake(error);
        else if (able()) wake();
        return error;
      }
    };
    const usable = () => (sessions = sessions.filter((one) => !one.closed && !one.destroyed));
    const able = () => usable().some((one) => one.load || one.most);
    const room = () => usable().reduce((sum, one) => sum + one.most, opening * limit);
    stopping.add(() => wake());
    const error = await add(socket);
    if (error) throw error;
    // All of them now, so that the first requests do not have to wait for them.
    await Promise.all(Array.from({ length: Math.ceil(count / limit) - 1 }, () => add()));
    return {
      // Takes a place in one of them. leave() gives it back.
      async take() {
        for (const since = now(); ;) {
          if (stopped) throw Error("stopped");
          if (givenUp) throw givenUp;
          const free = usable().find((one) => one.load < one.most);
          if (free) { free.load += 1; return free; }
          if (room() < count && opening * limit <= waiting.length && !(refused && able())) void add();
          // All places are taken and no other is coming, or not soon: this is all there is now.
          if ((refused && able()) || now() - since > STARVED_MS) info.least = Math.min(info.least, usable().reduce((sum, one) => sum + one.load, 0));
          const error = await new Promise((resolve) => waiting.push(resolve));
          if (error) throw error;
        }
      },
      leave(session) { session.load -= 1; wake(); },
    };
  }

  // Follows one request from the moment it is written. `start()` says that it now is.
  function follow(item) {
    let sentAt = null, headersAt = 0, over = false, timer, finish;
    const done = new Promise((resolve) => { finish = resolve; });
    const end = (report) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (sentAt !== null) underWay -= 1;
      running.delete(item.index);
      report();
      finish();
    };
    const fail = (error) => {
      if (flow.left?.()) flow.start(); // Nobody looked since it left.
      end(() => {
        const stayed = flow.cancel?.();
        // Nobody saw it leave, but it may have: with cancelling it, or before its end was sent.
        if (sentAt === null && (flow.begun || (flow.left && !stayed))) on.sent(item.index, sentAt = now());
        on.failed(item.index, stopped && sentAt !== null ? tr("멈춰서 응답을 기다리지 않았어요.") : explained(error, item.url), sentAt !== null);
      });
    };
    const flow = {
      done, fail,
      start(at = now()) {
        if (over || sentAt !== null) return;
        sentAt = at;
        info.most = Math.max(info.most, ++underWay);
        timer = setTimeout(() => fail(timedOut()), timeoutMs);
        on.sent(item.index, at);
      },
      async answer(status, statusText, headers, stream, complete) {
        flow.start(); // A server may answer before it has everything.
        flow.reading = true;
        headersAt = now();
        try {
          const { endedAt, ...read } = await readBody(stream, headers, { whole, complete }), cookies = headers["set-cookie"];
          end(() => on.done(item.index, { ...read, status, statusText, headers: plainHeaders(headers), setCookies: cookies ? [cookies].flat() : [],
            waiting: Math.max(0, headersAt - sentAt), elapsed: Math.max(0, endedAt - sentAt) }));
        } catch (error) {
          fail(error);
        }
      },
      get sent() { return sentAt !== null; },
      reading: false,
      begun: false, // The server has enough to start on it, though not the end.
      left: null, // For HTTP/2, where one that was made may still be here: whether it left.
      cancel: null, // For HTTP/2 it returns whether the request is sure to have stayed here.
    };
    running.set(item.index, flow);
    return flow;
  }

  function overHttp1(item, flow, options) {
    const url = new URL(item.url);
    const request = http.request({ ...options, method: item.method, path: url.pathname + url.search, headers: headersFor(item, "http/1.1"), setDefaultHeaders: false });
    flow.cancel = () => { request.destroy(); };
    request.on("response", (response) => flow.answer(response.statusCode, response.statusMessage || "", response.headers, response));
    request.on("error", flow.fail);
    return request;
  }
  // Whether a request left. One that was made may still be here: the server takes no more at
  // once, or earlier bodies are in the way. `first`: nobody looked yet since it was made. It
  // leaves at the end of that turn, so a connection that ends before never carried it, unless
  // another was cancelled meanwhile: that writes out what waits. When nobody knows, it counts
  // as sent. `pending`: the connection had ended already.
  const isHere = (stream) => stream.state.state === http2.constants.NGHTTP2_STREAM_STATE_IDLE;
  const hasLeft = (stream, first) => stream.pending ? false : stream.closed || stream.destroyed ? !first || stream.disturbed()
    : !isHere(stream);
  function overHttp2(item, flow, session, body) {
    const stream = session.request(headersFor(item, "h2"), { endStream: !body });
    const before = session.cancels;
    stream.disturbed = () => session.cancels !== before;
    flow.cancel = () => {
      const over = stream.pending || stream.closed || stream.destroyed; // left() has said what is known.
      const ended = session.closed; // After a GOAWAY no other request leaves, whatever is written.
      if (!ended) session.cancels += 1;
      stream.close(http2.constants.NGHTTP2_CANCEL);
      return over || ended || isHere(stream); // Cancelled where it waited, it never leaves.
    };
    // A reset without an error also looks like the end of the body. The difference is only
    // there at the moment the end is noted: after a reset the stream is closed already.
    let complete = false, over = false;
    const push = stream.push;
    stream.push = function (chunk, ...rest) {
      if (chunk === null && !stream.closed) complete = true;
      return push.call(stream, chunk, ...rest);
    };
    stream.on("end", () => { over = true; });
    stream.on("response", (headers) => flow.answer(headers[":status"], "", headers, stream, () => complete));
    stream.on("error", flow.fail);
    stream.on("close", () => {
      // A whole answer may still be decoded; the reader says when it is done.
      if (!(complete && over && flow.reading)) flow.fail(hungUp());
    });
    return stream;
  }

  /* ---- Everything at one moment ---- */

  // Writes the request into the connection except for its end. Returns what writes the end.
  async function holdHttp1(item, socket) {
    const flow = follow(item), held = [];
    let size = 0;
    socket.write = (chunk, encoding, callback) => {
      if (typeof encoding === "function") [encoding, callback] = [undefined, encoding];
      const bytes = Buffer.from(chunk, encoding);
      held.push(bytes);
      size += bytes.length;
      if (callback) queueMicrotask(callback);
      return true;
    };
    const request = overHttp1(item, flow, { createConnection: () => socket });
    request.on("close", () => socket.destroy());
    request.end(item.body);
    let bytes = Buffer.alloc(0), headEnd = -1;
    while (headEnd < 0 || size < headEnd + 4 + item.body.length) {
      if (socket.destroyed) throw hungUp();
      await turn();
      bytes = Buffer.concat(held);
      headEnd = bytes.indexOf("\r\n\r\n");
    }
    delete socket.write;
    const from = item.body.length < PACKET ? headEnd + 3 : bytes.length - 1;
    socket.write(bytes.subarray(0, from));
    flow.begun = from > headEnd + 3;
    const end = bytes.subarray(from);
    return { flow, send() { socket.write(end); flow.start(); } };
  }

  async function holdHttp2(items, session) {
    const flows = items.map(follow), streams = [];
    const size = items.reduce((sum, item) => sum + item.body.length + 60, 400);
    const early = size > FIRST_FLIGHT;
    if (early) {
      // The bodies are too long to go in one flight, so they go first, all but their ends.
      const written = items.map((item, at) => new Promise((resolve) => {
        let stream;
        try { stream = streams[at] = overHttp2(item, flows[at], session, true); } catch (error) { flows[at].fail(error); return resolve(); }
        flows[at].begun = true;
        stream.once("close", resolve);
        if (item.body.length > 1) stream.write(item.body.subarray(0, -1), resolve);
        else resolve();
      }));
      await Promise.race([Promise.all(written), pause(2000)]);
    }
    return { flows, session, async send() {
      const before = session.socketBelow.bytesWritten;
      let first = null, last = null;
      items.forEach((item, at) => {
        const flow = flows[at];
        if (running.get(item.index) !== flow) return; // It failed since.
        try {
          const stream = streams[at] ||= overHttp2(item, flow, session, item.body.length > 0);
          if (item.body.length) stream.end(early ? item.body.subarray(-1) : item.body);
          flow.left = () => hasLeft(stream, first === null);
        } catch (error) { flow.fail(error); } // The connection ended meanwhile.
      });
      // They leave when this turn is over. Wait for it, to say when that was.
      for (let turns = 0; last === null && turns < 2000 && !session.destroyed; turns++) {
        await turn();
        if (first === null && session.socketBelow.bytesWritten > before) {
          first = now();
          // The server takes fewer than it said. What goes later is not at the same moment, so it does not go.
          for (const flow of flows) if (flow.left && !flow.left()) flow.fail(noRoom());
        }
        if (first !== null && !session.state.outboundQueueSize) last = first === null || turns === 0 ? first : now();
      }
      const left = flows.filter((flow) => !flow.left || flow.left() || flow.fail(session.destroyed ? hungUp() : noRoom()));
      first ??= now();
      info.oneWrite = last === first;
      for (const flow of left) flow.start(first);
      return { first, last: last ?? now() };
    } };
  }

  async function race(items) {
    const origins = Map.groupBy(items, (item) => new URL(item.url).origin), ready = [];
    let refused = null;
    await Promise.all([...origins.values()].map(async (group) => {
      const failAll = (list, error) => list.forEach((item) => follow(item).fail(error));
      let socket;
      try { socket = await connect(group[0].url); } catch (error) { return failAll(group, error); }
      if (isH2(socket)) {
        try { group.forEach(checkHttp2); } catch (error) { refused ||= error; return; }
        // Each connection takes what the server allows in one, and the others open together.
        const share = async (list, given) => {
          let session;
          try { session = await openSession(list[0].url, given || await connect(list[0].url)); } catch (error) { return failAll(list, error); }
          const most = Math.max(1, session.most), rest = [];
          for (let at = most; at < list.length; at += most) rest.push(list.slice(at, at + most));
          await Promise.all([holdHttp2(list.slice(0, most), session).then((held) => ready.push(held)), ...rest.map((part) => share(part))]);
        };
        await share(group, socket);
        return;
      }
      await Promise.all(group.map(async (item, at) => {
        try {
          const own = at ? await connect(item.url) : socket;
          ready.push({ order: item.index, ...await holdHttp1(item, own) });
        } catch (error) {
          (running.get(item.index) || follow(item)).fail(error);
        }
      }));
    }));
    // All at once means all of them or none.
    if (refused) for (const item of items) (running.get(item.index) || follow(item)).fail(refused);
    if (refused) return [];
    if (!stopped) await pause(SETTLE_MS); // The first parts arrive before the ends leave.
    if (stopped) return [];
    const single = ready.filter(({ flow }) => flow).sort((a, b) => a.order - b.order), shared = ready.filter(({ session }) => session);
    for (const { session } of shared) if (!session.destroyed) session.ping(() => {}); // Wakes the connection up.
    if (shared.length) await turn();
    const packets = shared.map((one) => one.send()); // Starts in this turn, and so does what follows.
    for (const one of single) one.send();
    const spans = await Promise.all(packets);
    await Promise.all(ready.flatMap(({ flow, flows }) => flows || [flow]).map(({ done }) => done));
    return spans;
  }

  /* ---- `concurrency` in flight ---- */

  async function steadyHttp2(item, flow, sessions) {
    checkHttp2(item);
    const session = await sessions.take();
    let stream;
    try { stream = overHttp2(item, flow, session, item.body.length > 0); } catch (error) { sessions.leave(session); throw error; }
    let place = session, timer;
    const leave = () => { clearTimeout(timer); if (place) sessions.leave(place); place = null; };
    stream.once("close", leave);
    if (item.body.length) stream.end(item.body);
    const at = now();
    let first = true;
    flow.left = () => hasLeft(stream, first);
    await turn();
    if (flow.left()) flow.start(at);
    first = false;
    while (!flow.left()) {
      if (session.closed) flow.fail(hungUp());
      else if (now() - at > timeoutMs) flow.fail(noRoom());
      if (running.get(item.index) !== flow) break;
      await pause(2);
      if (flow.left()) flow.start();
    }
    await flow.done;
    if (!flow.sent) return leave(); // It never had a place at the server.
    // Its place is free when both sides are done. A server may answer before it has the whole
    // body, and may never read the rest.
    if (place) timer = setTimeout(() => { flow.cancel(); timer = setTimeout(leave, LINGER_MS); }, LINGER_MS);
  }

  async function steady(next, concurrency) {
    const places = new Map(); // One per server: its sockets, or its HTTP/2 sessions.
    const place = (url) => {
      const { origin } = new URL(url);
      if (!places.has(origin)) places.set(origin, (async () => {
        const first = await connect(url);
        if (isH2(first)) return { sessions: await openSessions(url, first, concurrency) };
        // The rest of the connections, so that the first requests do not have to wait for them.
        const warm = [first, ...(await Promise.allSettled(Array.from({ length: concurrency - 1 }, () => connect(url)))).flatMap(({ value }) => value || [])];
        const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency, maxFreeSockets: concurrency });
        agent.createConnection = (_options, callback) => {
          const socket = warm.find((one) => !one.destroyed);
          if (socket) { warm.splice(warm.indexOf(socket), 1); return socket; }
          connect(url).then((made) => callback(null, made), callback);
          return undefined;
        };
        return { agent };
      })());
      return places.get(origin);
    };
    const lane = async () => {
      for (let item = await next(); item && !stopped; item = await next()) {
        const flow = follow(item);
        try {
          const { agent, sessions } = await place(item.url);
          if (stopped) { running.delete(item.index); return; }
          if (sessions) await steadyHttp2(item, flow, sessions);
          else {
            const { hostname, port } = new URL(item.url);
            const request = overHttp1(item, flow, { agent, host: hostname, port });
            request.once("socket", () => flow.start());
            request.end(item.body);
          }
        } catch (error) {
          flow.fail(error);
        }
        await flow.done;
      }
    };
    await Promise.all(Array.from({ length: concurrency }, lane));
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    close(); // First, so that cancelling writes nothing more. Then what left, before any is cancelled.
    const flows = [...running.values()];
    for (const flow of flows) { if (flow.left?.()) flow.start(); flow.left = null; }
    for (const flow of flows) flow.fail(Error("stopped"));
    for (const wake of stopping) wake();
  }
  function close() {
    for (const socket of open) socket.destroy();
  }
  return { race, steady, stop, close, info };
}

module.exports = { createWire, KEPT_TEXT };
