// Compares two responses line by line. Knows nothing about the page: it runs in a
// worker (response-diff-worker.mjs) so a 10 MB body never stops the window.

import { hashText } from "./text-hash.mjs";

/* ---- Lining up two lists ---- */

// Returns [left index, right index] for the items that stay, in order.
export function align(left, right) {
  const pairs = [];
  alignRange(left, right, 0, left.length, 0, right.length, pairs, 0);
  return pairs;
}
const MAX_EDITS = 400;
function alignRange(left, right, a, aEnd, b, bEnd, pairs, depth) {
  while (a < aEnd && b < bEnd && left[a] === right[b]) pairs.push([a++, b++]);
  const tail = [];
  while (a < aEnd && b < bEnd && left[aEnd - 1] === right[bEnd - 1]) tail.push([--aEnd, --bEnd]);
  if (a < aEnd && b < bEnd) {
    const few = shortestEdit(left, right, a, aEnd, b, bEnd);
    if (few) for (const pair of few) pairs.push(pair);
    else if (depth < 40) {
      // Too different for an exact answer: hold on to items that appear once on both sides.
      let fromA = a, fromB = b;
      for (const [x, y] of anchors(left, right, a, aEnd, b, bEnd)) {
        alignRange(left, right, fromA, x, fromB, y, pairs, depth + 1);
        pairs.push([x, y]);
        fromA = x + 1;
        fromB = y + 1;
      }
      if (fromA !== a || fromB !== b) alignRange(left, right, fromA, aEnd, fromB, bEnd, pairs, depth + 1);
    }
  }
  while (tail.length) pairs.push(tail.pop());
}
// Myers' algorithm, given up after MAX_EDITS insertions and deletions.
function shortestEdit(left, right, a, aEnd, b, bEnd) {
  const n = aEnd - a, m = bEnd - b, limit = Math.min(n + m, MAX_EDITS), size = 2 * limit + 3, middle = limit + 1;
  const reach = new Int32Array(size), trace = [];
  for (let edits = 0; edits <= limit; edits++) {
    trace.push(reach.slice(middle - edits - 1, middle + edits + 2));
    for (let k = -edits; k <= edits; k += 2) {
      let x = k === -edits || (k !== edits && reach[middle + k - 1] < reach[middle + k + 1])
        ? reach[middle + k + 1] : reach[middle + k - 1] + 1;
      while (x < n && x - k < m && left[a + x] === right[b + x - k]) x++;
      reach[middle + k] = x;
      if (x < n || x - k < m) continue;
      const pairs = [];
      let y = x - k;
      for (let step = edits; step >= 0; step--) {
        const before = trace[step], at = (line) => before[line + step + 1], line = x - y;
        const from = line === -step || (line !== step && at(line - 1) < at(line + 1)) ? line + 1 : line - 1;
        const startX = step ? at(from) : 0, startY = step ? startX - from : 0;
        while (x > startX && y > startY) pairs.push([a + --x, b + --y]);
        x = startX;
        y = startY;
      }
      return pairs.reverse();
    }
  }
  return null;
}
function anchors(left, right, a, aEnd, b, bEnd) {
  const seen = new Map();
  for (let i = a; i < aEnd; i++) seen.set(left[i], seen.has(left[i]) ? null : { x: i, y: -1 });
  for (let j = b; j < bEnd; j++) {
    const one = seen.get(right[j]);
    if (one) seen.set(right[j], one.y < 0 ? { x: one.x, y: j } : null);
  }
  // The longest run of them that is in the same order on both sides.
  const once = [...seen.values()].filter((one) => one && one.y >= 0).sort((one, two) => one.x - two.x);
  const ends = [];
  for (const one of once) {
    let low = 0, high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (ends[mid].y < one.y) low = mid + 1;
      else high = mid;
    }
    one.before = ends[low - 1];
    ends[low] = one;
  }
  const chain = [];
  for (let one = ends.at(-1); one; one = one.before) chain.push([one.x, one.y]);
  return chain.reverse();
}

/* ---- Values that differ every time ---- */

const DATE_TIME = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ID_NAME = /^(?:_?id|uuid|guid|ulid|nonce|etag|cursor)$|(?:Id|ID|Uuid|UUID|[_-]id|[_-]uuid)$/;
const TIME_NAME = /^(?:time|date|datetime|timestamp|now|iat|exp|nbf)$|(?:At|Time|Date|Timestamp|[_-](?:at|time|date|timestamp))$/;
const HEADER_NAME = /^(?:date|age|expires|etag|set-cookie|traceparent|tracestate|cf-ray|server-timing|via|x-runtime|x-served-by|x-cache.*|x-amz.*-id.*|x-amzn-trace-id|x-b3-.*|.*(?:request|trace|correlation|transaction)-?id|.*(?:response|elapsed|process)-time|.*ratelimit-(?:remaining|reset|used))$/i;
const exactly = (pattern, text) => text.replace(pattern, "") === "";
const isTime = (value) => typeof value === "string"
  ? exactly(DATE_TIME, value) || /^\d{4}-\d{2}-\d{2}$/.test(value) || /^1\d{9}(?:\d{3})?$/.test(value)
  : typeof value === "number" && value >= 1e9 && value < 1e14;

// Only says so for a time or an id that is there: "id": null against "id": 7 is a real change.
export function changesEveryTime(name, value) {
  if (typeof value !== "string" && typeof value !== "number") return false;
  if (value === "") return false;
  if (ID_NAME.test(name) || (TIME_NAME.test(name) && isTime(value))) return true;
  return typeof value === "string" && value.length < 80 && (exactly(DATE_TIME, value) || exactly(UUID, value));
}
// Also for grouping the answers of a run (concurrent/store.cjs).
export const maskText = (line) => line.replace(DATE_TIME, "<time>").replace(UUID, "<id>");

/* ---- JSON ---- */

// A number JavaScript cannot hold, kept the way the server wrote it.
class Exact {
  constructor(text) { this.text = text; }
}
const digits = (text) => text.replace(/[eE].*$/, "").replace(/^[-0.]+|\./g, "").length;
// Too large or too small for a number here: 1e400 reads as Infinity, 1e-400 as 0.
const outOfRange = (value, text) => !Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.replace(/[eE].*$/, "")));
function parse(text) {
  const value = /\d[\d.]{15}|\d[eE][+-]?\d{3}/.test(text)
    ? JSON.parse(text, (_key, value, context) =>
      typeof value === "number" && context?.source &&
        (outOfRange(value, context.source) || (digits(context.source) > 15 && String(value) !== context.source))
        ? new Exact(context.source) : value)
    : JSON.parse(text);
  // Of {"a":1,"a":2} only the last is left: such a text is compared as text.
  if (countPairs(text) !== countKeys(value)) throw Error("duplicate keys");
  return value;
}
// Every pair has one colon outside a string.
function countPairs(text) {
  let pairs = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 58) pairs++;
    else if (code === 34) while (text.charCodeAt(++i) !== 34) if (text.charCodeAt(i) === 92) i++;
  }
  return pairs;
}
function countKeys(root) {
  let count = 0;
  const open = [root];
  while (open.length) {
    const value = open.pop();
    if (!isObject(value)) continue;
    if (isList(value)) { for (const item of value) if (isObject(item)) open.push(item); continue; }
    for (const key of Object.keys(value)) { count++; if (isObject(value[key])) open.push(value[key]); }
  }
  return count;
}
const isList = Array.isArray;
const isObject = (value) => value !== null && typeof value === "object" && !(value instanceof Exact);
const show = (value) => value instanceof Exact ? value.text : JSON.stringify(value);
const equal = (a, b) => a === b || (a instanceof Exact && b instanceof Exact && a.text === b.text);

// Paths are lists of keys; every list position is `null`, so "items[*].id" means each item's id.
function ignoreTree(paths) {
  const root = { next: new Map(), end: false };
  for (const path of paths) {
    let node = root;
    for (const key of path) {
      if (!node.next.has(key)) node.next.set(key, { next: new Map(), end: false });
      node = node.next.get(key);
    }
    node.end = true;
  }
  return root;
}

const KEPT = 2 ** 52; // Two of these still add up exactly, in either order.

const NAMING = ["id", "_id", "uuid", "key", "code", "slug", "name"];

class JsonRows {
  rows = [];
  changes = 0;
  skipped = 0;
  hashes = new WeakMap();
  constructor(left, right, { paths = [], volatile = false }) {
    this.volatile = volatile;
    this.walk(left, right, 0, undefined, [], ignoreTree(paths));
  }
  ignored(name, value, node) {
    return node?.end || (this.volatile && name !== undefined && changesEveryTime(String(name), value));
  }
  row(type, depth, l, r, path, open = false) {
    this.rows.push({ type, depth, l, r, path, open });
  }
  // The same for two values exactly when nothing that counts differs, whatever the order of keys.
  hash(value, name, node) {
    if (this.ignored(name, value, node)) return isObject(value) ? 3 : typeof value === "string" ? 5 : 7;
    if (!isObject(value)) return hashText(show(value), 11);
    const known = this.hashes.get(value);
    if (known !== undefined) return known;
    let result = isList(value) ? 13 : 17;
    if (isList(value))
      for (const item of value) result = hashText(result + "," + this.hash(item, "", node?.next.get(null)), 19);
    else
      for (const key of Object.keys(value))
        result = (result + (hashText(key + ":" + this.hash(value[key], key, node?.next.get(key)), 23) % KEPT)) % KEPT;
    this.hashes.set(value, result);
    return result;
  }
  walk(left, right, depth, name, path, node) {
    const label = typeof name === "string" ? JSON.stringify(name) + ": " : "";
    if (this.ignored(name, left, node) && this.ignored(name, right, node)) {
      const short = (value) => label + (isObject(value) ? (isList(value) ? "[…]" : "{…}") : show(value));
      const same = !isObject(left) && equal(left, right);
      if (!same) this.skipped++;
      return this.row(same ? "same" : "skip", depth, short(left), short(right), path);
    }
    if (isObject(left) && isObject(right) && isList(left) === isList(right)) {
      const [open, close] = isList(left) ? "[]" : "{}";
      const sizes = [left, right].map((value) => (isList(value) ? value : Object.keys(value)).length);
      if (!sizes[0] && !sizes[1]) return this.row("same", depth, label + open + close, label + open + close, path);
      this.row("same", depth, label + open, label + open, path, true);
      if (isList(left)) this.list(left, right, depth + 1, path, node);
      else this.object(left, right, depth + 1, path, node);
      return this.row("same", depth, close, close, path);
    }
    if (!isObject(left) && !isObject(right)) {
      const same = equal(left, right);
      if (!same) this.changes++;
      return this.row(same ? "same" : "change", depth, label + show(left), label + show(right), path);
    }
    // One side is a list or an object and the other is not.
    this.changes++;
    const sides = [left, right].map((value) => this.lines(value, depth, name, path));
    for (let i = 0; i < Math.max(sides[0].length, sides[1].length); i++) {
      const [l, r] = sides.map((lines) => lines[i]);
      this.row(l && r ? "change" : l ? "remove" : "add", (l || r).depth, l?.text ?? null, r?.text ?? null, path);
    }
  }
  object(left, right, depth, path, node) {
    for (const key of Object.keys(left)) {
      const next = node?.next.get(key), at = [...path, key];
      if (Object.hasOwn(right, key)) this.walk(left[key], right[key], depth, key, at, next);
      else this.one("remove", left[key], depth, key, at, next);
    }
    for (const key of Object.keys(right))
      if (!Object.hasOwn(left, key)) this.one("add", right[key], depth, key, [...path, key], node?.next.get(key));
  }
  // Something only one side has.
  one(type, value, depth, name, path, node) {
    const skip = node?.end;
    if (skip) this.skipped++;
    else this.changes++;
    for (const { depth: at, text } of this.lines(value, depth, name, path))
      this.row(skip ? "skip" : type, at, type === "remove" ? text : null, type === "add" ? text : null, path);
  }
  list(left, right, depth, path, node) {
    const next = node?.next.get(null), at = [...path, null];
    const [a, b] = [left, right].map((items) => items.map((item) => this.hash(item, "", next)));
    let x = 0, y = 0;
    for (const [toX, toY] of [...align(a, b), [left.length, right.length]]) {
      this.between(left.slice(x, toX), right.slice(y, toY), depth, at, next);
      if (toX < left.length) this.walk(left[toX], right[toY], depth, undefined, at, next);
      x = toX + 1;
      y = toY + 1;
    }
  }
  // Items without an equal partner: pair the ones that are the same thing, then show what changed in them.
  between(left, right, depth, path, node) {
    const naming = left.length && right.length && NAMING.find((name) => !node?.next.get(name)?.end &&
      [...left, ...right].every((item) => isObject(item) && !isList(item) && Object.hasOwn(item, name) &&
        !isObject(item[name]) && item[name] !== null && !this.ignored(name, item[name], null)));
    const names = (items) => items.map((item) => show(item[naming]));
    const pairs = naming ? align(names(left), names(right))
      : left.slice(0, right.length).map((_, i) => [i, i]);
    let x = 0, y = 0;
    for (const [toX, toY] of [...pairs, [left.length, right.length]]) {
      for (; x < toX; x++) this.one("remove", left[x], depth, undefined, path, node);
      for (; y < toY; y++) this.one("add", right[y], depth, undefined, path, node);
      if (toX < left.length && toY < right.length) this.walk(left[toX], right[toY], depth, undefined, path, node);
      x = toX + 1;
      y = toY + 1;
    }
  }
  lines(value, depth, name) {
    const out = [];
    const add = (value, depth, name) => {
      const label = typeof name === "string" ? JSON.stringify(name) + ": " : "";
      if (!isObject(value)) return out.push({ depth, text: label + show(value) });
      const [open, close] = isList(value) ? "[]" : "{}", keys = Object.keys(value);
      if (!keys.length) return out.push({ depth, text: label + open + close });
      out.push({ depth, text: label + open });
      for (const key of keys) add(value[key], depth + 1, isList(value) ? undefined : key);
      out.push({ depth, text: close });
    };
    add(value, depth, name);
    return out;
  }
}

/* ---- Any other text ---- */

function textRows(left, right, { volatile = false }) {
  // How the lines end is compared too, but on its own: it would mark every line.
  const [a, b] = [left, right].map((text) => text.split(/\r?\n/));
  const [endsA, endsB] = [left, right].map((text) => text.match(/\r?\n/g) || []);
  const mask = volatile ? maskText : (line) => line;
  const rows = [];
  let changes = 0, skipped = 0, endings = 0, x = 0, y = 0;
  const row = (type, l, r) => rows.push({ type, depth: 0, l, r, path: null, open: false });
  for (const [toX, toY] of [...align(a.map(mask), b.map(mask)), [a.length, b.length]]) {
    while (x < toX || y < toY) {
      changes++;
      if (x < toX && y < toY) row("change", a[x++], b[y++]);
      else if (x < toX) row("remove", a[x++], null);
      else row("add", null, b[y++]);
    }
    if (toX === a.length) break;
    const same = a[toX] === b[toY];
    if (!same) skipped++;
    if (endsA[toX] && endsB[toY] && endsA[toX] !== endsB[toY]) endings++;
    row(same ? "same" : "skip", a[toX], b[toY]);
    x = toX + 1;
    y = toY + 1;
  }
  return { rows, changes: changes + (endings ? 1 : 0), skipped, endings };
}

/* ---- Headers ---- */

export function diffHeaders(left, right, { headers: ignored = [], volatile = false } = {}) {
  const [a, b] = [left, right].map((headers) =>
    new Map(Object.entries(headers || {}).map(([name, value]) => [name.toLowerCase(), String(value)])));
  return [...new Set([...a.keys(), ...b.keys()])].sort().map((name) => {
    const l = a.get(name) ?? null, r = b.get(name) ?? null;
    const skip = ignored.includes(name) || (volatile && HEADER_NAME.test(name));
    return { name, l, r, type: l === r ? "same" : skip ? "skip" : l === null ? "add" : r === null ? "remove" : "change" };
  });
}

/* ---- Bodies that are not whole text ---- */

// `bodyHash` stands for the bytes that arrived: "" when the text says it all, missing in
// records of older versions. Text decoded from other bytes holds U+FFFD in their place.
export const lossy = ({ body, bodyHash }) => bodyHash !== "" && String(body || "").includes("\ufffd");

// Whether two bodies have the same bytes: true, false, or null when that cannot be known.
export function sameBody(left, right) {
  if (left.bodyHash && right.bodyHash) return left.bodyHash === right.bodyHash;
  if (left.bytes && right.bytes && left.bytes !== right.bytes) return false;
  const [one, two] = [left, right].map(({ body }) => String(body || ""));
  if (left.bodyTruncated || right.bodyTruncated) {
    const both = Math.min(one.length, two.length);
    return one.slice(0, both) === two.slice(0, both) ? null : false;
  }
  if (one !== two) return false;
  return lossy(left) || lossy(right) ? null : true;
}

/* ---- One comparison, read page by page ---- */

const CONTEXT = 2;
const LONGEST = 2000;

export class ResponseDiff {
  // `left` and `right` are body texts; options: { paths, volatile, all }.
  constructor(left, right, options = {}) {
    let result = null;
    try {
      const [a, b] = [parse(left), parse(right)];
      if (isObject(a) || isObject(b)) result = new JsonRows(a, b, options);
    } catch {} // Not JSON, or nested deeper than the stack: compare the text.
    this.json = !!result;
    result ||= textRows(left, right, options);
    this.rows = result.rows;
    this.items = options.all ? null : this.#changedOnly();
    this.summary = {
      json: this.json, changes: result.changes, skipped: result.skipped,
      ...(result.endings ? { endings: result.endings } : {}), // Lines that only end differently.
      total: (this.items || this.rows).length,
    };
  }
  // The changed lines, two lines around them, and the lines that open the object they are in.
  #changedOnly() {
    const { rows } = this, shown = new Uint8Array(rows.length), opened = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].type !== "same") {
        for (let at = Math.max(0, i - CONTEXT); at <= Math.min(rows.length - 1, i + CONTEXT); at++) shown[at] = 1;
        for (let depth = 0; depth < rows[i].depth; depth++) shown[opened[depth]] = 1;
      }
      if (rows[i].open) opened[rows[i].depth] = i;
    }
    const items = [];
    for (let i = 0; i < rows.length; i++) {
      if (shown[i]) { items.push(i); continue; }
      const from = i;
      while (i + 1 < rows.length && !shown[i + 1]) i++;
      items.push(from === i ? i : { from, to: i + 1 }); // "1 same line" takes as much room as the line.
    }
    return items;
  }
  page(start, count) {
    if (!this.items) return this.lines(start, start + count);
    return this.items.slice(start, start + count).map((item) => typeof item === "number" ? line(this.rows[item]) : { gap: item });
  }
  lines(from, to) {
    return this.rows.slice(from, to).map(line);
  }
}

// What the page draws. A very long line is cut around the part that changed.
function line({ type, depth, l, r, path }) {
  let mark = null;
  if (type === "change" && l !== null && r !== null) {
    let start = 0, end = 0;
    const most = Math.min(l.length, r.length);
    while (start < most && l[start] === r[start]) start++;
    while (end < most - start && l.at(-1 - end) === r.at(-1 - end)) end++;
    // Not through the middle of an emoji.
    if (start && /[\uD800-\uDBFF]/.test(l[start - 1])) start--;
    if (end && /[\uDC00-\uDFFF]/.test(l.at(-end))) end--;
    mark = [start, end];
  }
  const side = (text) => {
    if (text === null) return null;
    const from = mark && text.length > LONGEST ? Math.max(0, mark[0] - 200) : 0;
    const to = Math.min(text.length, from + LONGEST);
    const changedTo = mark ? Math.min(to, text.length - mark[1]) : from;
    return {
      before: (from ? "…" : "") + text.slice(from, mark ? mark[0] : to),
      changed: mark ? text.slice(mark[0], changedTo) : "",
      after: (mark ? text.slice(changedTo, to) : "") + (to < text.length ? "…" : ""),
    };
  };
  return { type, depth, l: side(l), r: side(r), path };
}

// "items[*].createdAt"
export const pathLabel = (path) => path.reduce((text, key) =>
  key === null ? text + "[*]"
    : /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(key) ? text + (text ? "." : "") + key
      : `${text}[${JSON.stringify(key)}]`, "") || "$";
