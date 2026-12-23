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

const CONNECT_MS = 10000, SETTLE_MS = 100;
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
  const open = new Set(), running = new Map(), info = { protocol: "", connections: 0, oneWrite: false };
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

  async function openSession(url, socket) {
    const session = http2.connect(new URL(url).origin, { createConnection: () => socket, settings: { enablePush: false, initialWindowSize: 1024 * 1024 } });
    session.on("error", () => {});
    session.socketBelow = socket;
    session.load = 0;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(Error("timeout"), { code: "ETIMEDOUT" })), CONNECT_MS);
      session.once("remoteSettings", (settings) => { clearTimeout(timer); session.most = Math.max(1, Math.min(settings.maxConcurrentStreams ?? 100, 100)); resolve(); });
      session.once("close", () => { clearTimeout(timer); reject(hungUp()); });
    });
    session.setLocalWindowSize(16 * 1024 * 1024);
    return session;
  }

  // Follows one request from the moment it is written. `start()` says that it now is.
  function follow(item) {
    let sentAt = null, headersAt = 0, over = false, timer, finish;
    const done = new Promise((resolve) => { finish = resolve; });
    const end = (report) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      running.delete(item.index);
      report();
      finish();
    };
    const fail = (error) => end(() => {
      flow.close?.();
      on.failed(item.index, stopped && sentAt !== null ? tr("멈춰서 응답을 기다리지 않았어요.") : explained(error, item.url), sentAt !== null);
    });
    const flow = {
      done, fail,
      start(at = now()) {
        if (over || sentAt !== null) return;
        sentAt = at;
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
      close: null, reading: false,
    };
    running.set(item.index, flow);
    return flow;
  }

  function overHttp1(item, flow, options) {
    const url = new URL(item.url);
    const request = http.request({ ...options, method: item.method, path: url.pathname + url.search, headers: headersFor(item, "http/1.1"), setDefaultHeaders: false });
    flow.close = () => request.destroy();
    request.on("response", (response) => flow.answer(response.statusCode, response.statusMessage || "", response.headers, response));
    request.on("error", flow.fail);
    return request;
  }
  function overHttp2(item, flow, session, body) {
    const stream = session.request(headersFor(item, "h2"), { endStream: !body });
    session.load += 1;
    flow.close = () => stream.close(http2.constants.NGHTTP2_CANCEL);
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
      session.load -= 1;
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
        const stream = overHttp2(item, flows[at], session, true);
        streams.push(stream);
        stream.once("close", resolve);
        if (item.body.length > 1) stream.write(item.body.subarray(0, -1), resolve);
        else resolve();
      }));
      await Promise.race([Promise.all(written), pause(2000)]);
    }
    return { flows, session, async send() {
      const before = session.socketBelow.bytesWritten;
      items.forEach((item, at) => {
        if (early) streams[at].end(item.body.subarray(-1));
        else {
          const stream = overHttp2(item, flows[at], session, item.body.length > 0);
          if (item.body.length) stream.end(item.body);
        }
      });
      // They leave when this turn is over. Wait for it, to say when that was.
      let first = null, last = null;
      for (let turns = 0; last === null && turns < 2000 && !session.destroyed; turns++) {
        await turn();
        if (first === null && session.socketBelow.bytesWritten > before) first = now();
        if (first !== null && !session.state.outboundQueueSize) last = first === null || turns === 0 ? first : now();
      }
      first ??= now();
      info.oneWrite = last === first;
      for (const flow of flows) flow.start(first);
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
        let left = group;
        while (left.length) {
          try {
            const session = await openSession(left[0].url, socket || await connect(left[0].url));
            socket = null;
            const mine = left.slice(0, session.most);
            left = left.slice(session.most);
            ready.push(await holdHttp2(mine, session));
          } catch (error) { failAll(left, error); left = []; }
        }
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
    for (const { session } of shared) session.ping(() => {}); // Wakes the connection up.
    if (shared.length) await turn();
    const packets = shared.map((one) => one.send()); // Starts in this turn, and so does what follows.
    for (const one of single) one.send();
    const spans = await Promise.all(packets);
    await Promise.all(ready.flatMap(({ flow, flows }) => flows || [flow]).map(({ done }) => done));
    return spans;
  }

  /* ---- `concurrency` in flight ---- */

  async function steady(next, concurrency) {
    const places = new Map(); // One per server: its sockets, or its HTTP/2 sessions.
    const place = (url) => {
      const { origin } = new URL(url);
      if (!places.has(origin)) places.set(origin, (async () => {
        const first = await connect(url);
        if (isH2(first)) {
          const sessions = [await openSession(url, first)];
          let opening = null;
          return { async session() {
            for (;;) {
              const free = sessions.find((one) => !one.closed && !one.destroyed && one.load < one.most);
              if (free) return free;
              opening ||= connect(url).then((socket) => openSession(url, socket)).then((one) => { sessions.push(one); }).finally(() => { opening = null; });
              await opening;
            }
          } };
        }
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
          const { agent, session } = await place(item.url), carrier = session && await session();
          if (stopped) { running.delete(item.index); return; }
          if (carrier) {
            checkHttp2(item);
            const stream = overHttp2(item, flow, carrier, item.body.length > 0);
            if (item.body.length) stream.end(item.body);
            flow.start();
          } else {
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
    for (const flow of [...running.values()]) flow.fail(Error("stopped"));
    close();
  }
  function close() {
    for (const socket of open) socket.destroy();
  }
  return { race, steady, stop, close, info };
}

module.exports = { createWire, KEPT_TEXT };
