"use strict";

const { createHash } = require("node:crypto");
const { changesEveryTime, maskText } = require("../../ui/response-diff.mjs");
const { binaryType } = require("../../ui/response-text.mjs");

// What a run received. It stays in the worker: the page and main only get a short row
// for each request, and ask for a whole one when somebody opens it.
const KEPT_BODY = 512 * 1024, LONGEST_SECRET = 64 * 1024;
const MOST_TEXT = 96 * 1024 * 1024, SHORT = 4096, PREVIEW = 200, REQUEST_BODY = 64 * 1024;

const digest = (text) => createHash("sha256").update(text).digest("base64");
// The same answer apart from times and ids, which differ on every send.
function withoutChanging(text) {
  try {
    return JSON.stringify(JSON.parse(text), (name, value) => changesEveryTime(name, value) ? "<changes>" : value);
  } catch {
    return maskText(text);
  }
}

// mask: takes OAuth tokens out of everything that is kept, or null when there are none.
function createStore({ mostText = MOST_TEXT, mask = null } = {}) {
  const clean = (value) => mask ? mask(value) : value;
  // Reads a little further than it keeps, so that no half of a token is left at the end.
  const start = (body, most) => mask ? mask(mask.cut(body.subarray(0, most + LONGEST_SECRET).toString("utf8"), most)) : body.subarray(0, most).toString("utf8");
  const bodies = new Map(), numbers = new Map(), entries = new Map();
  let text = 0;
  const numberOf = (key) => {
    if (!numbers.has(key)) numbers.set(key, numbers.size);
    return numbers.get(key);
  };
  // Equal bodies are kept once. When there is too much, new ones keep only their start.
  function keep({ body, bytes, hash, cut }, headers) {
    const known = bodies.get(hash);
    if (known) return known;
    let kept = body.subarray(0, KEPT_BODY).toString("utf8");
    const binary = binaryType(headers, kept);
    const loose = cut || binary || body.length > KEPT_BODY ? hash : digest(withoutChanging(kept));
    let short = cut || body.length > KEPT_BODY;
    if (mask) kept = start(body, KEPT_BODY);
    if (kept.length > SHORT && text + kept.length > mostText) {
      kept = Buffer.from(kept.slice(0, SHORT)).toString();
      short = true;
    }
    text += kept.length;
    const made = { text: kept, bytes, short, exact: numberOf("exact " + hash), loose: numberOf("loose " + loose), preview: binary ? "" : kept.slice(0, PREVIEW).replace(/\s+/g, " ").trim(), binary: binary || "" };
    bodies.set(hash, made);
    return made;
  }
  return {
    sending({ index, url, method, headers, body }) {
      const shown = body.length > REQUEST_BODY;
      entries.set(index, { request: { ...clean({ url, method, headers }), body: start(body, REQUEST_BODY), bodyTruncated: shown } });
    },
    // Returns the short row, and the start of the body when it is a new one.
    answered(index, { status, statusText, headers, setCookies, waiting, elapsed, ...read }) {
      const before = bodies.size, body = keep(read, headers);
      Object.assign(entries.get(index), { response: { status, ...clean({ statusText, headers, setCookies }), waiting, elapsed, bytes: read.bytes, hash: read.hash } });
      return { row: { status, elapsed, bytes: read.bytes, exact: body.exact, loose: body.loose },
        sample: bodies.size > before ? { exact: body.exact, preview: body.preview, binary: body.binary } : null };
    },
    note(index, more) { Object.assign(entries.get(index) || {}, clean(more)); },
    read(index) {
      const entry = entries.get(index);
      if (!entry) return null;
      const { response, ...rest } = entry, body = response && bodies.get(response.hash);
      if (!response) return { ...rest, response: null };
      const { hash, ...shown } = response;
      return { ...rest, response: { ...shown, body: body.text, bodyTruncated: body.short } };
    },
    size: () => text,
  };
}

module.exports = { createStore };
