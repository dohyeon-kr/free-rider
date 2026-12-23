"use strict";

// Finds known secret values in a text and puts a label in their place.
//
// A value changes on its way: a URL writes "p@ss" as "p%40ss", JSON escapes
// quotes, a host name becomes lower case, Basic Auth joins it with a name and
// writes Base64. Listing such forms always misses one. So the text is read back
// instead: every escape is undone, letter case is ignored, and whatever looks
// like Base64 is decoded, and the value is looked for in there.
// Everything is one pass over the text, so a large body takes no longer than
// its size.

const TOO_MUCH_SECRET = "Free Rider keeps so much secret text here that it cannot check what is safe to show, so nothing is shown. The user can remove very long environment values and restart the app.";
const MIN = 3, EXACT_CASE = 6; // Shorter values would match ordinary words in any case.
const QUOTE_ESCAPES = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
const ENTITIES = [["&amp;", 38], ["&lt;", 60], ["&gt;", 62], ["&quot;", 34], ["&#34;", 34], ["&#39;", 39], ["&#x27;", 39], ["&#x2f;", 47], ["&apos;", 39]];

const hex = (code) => code >= 48 && code <= 57 ? code - 48 : code >= 97 && code <= 102 ? code - 87 : code >= 65 && code <= 70 ? code - 55 : -1;
// "+" is how a form writes a space, and a URL turns "\\" into "/".
const fold = (code) => code >= 65 && code <= 90 ? code + 32 : code === 43 ? 32 : code === 92 ? 47 : code;

// The text as UTF-8 bytes, and where in the text each byte came from.
function read(text, undo) {
  let bytes = new Uint8Array(text.length + 16), at = new Uint32Array(text.length + 17), size = 0, high = 0;
  const put = (byte, from) => {
    if (size + 1 >= bytes.length) {
      const more = new Uint8Array(bytes.length * 2), where = new Uint32Array(bytes.length * 2 + 1);
      more.set(bytes); where.set(at);
      bytes = more; at = where;
    }
    bytes[size] = byte;
    at[size++] = from;
  };
  const putCode = (code, from) => {
    if (code < 0x80) return put(code, from);
    if (code < 0x800) { put(0xc0 | code >> 6, from); return put(0x80 | code & 63, from); }
    if (code < 0x10000) { put(0xe0 | code >> 12, from); put(0x80 | code >> 6 & 63, from); return put(0x80 | code & 63, from); }
    put(0xf0 | code >> 18, from); put(0x80 | code >> 12 & 63, from); put(0x80 | code >> 6 & 63, from); put(0x80 | code & 63, from);
  };
  const putUnit = (unit, from) => {
    if (unit >= 0xd800 && unit < 0xdc00) { high = unit; return; }
    if (high && unit >= 0xdc00 && unit < 0xe000) unit = 0x10000 + (high - 0xd800 << 10) + (unit - 0xdc00);
    high = 0;
    putCode(unit, from);
  };
  const pair = (index) => {
    const first = hex(text.charCodeAt(index)), second = hex(text.charCodeAt(index + 1));
    return first < 0 || second < 0 ? -1 : first * 16 + second;
  };
  for (let i = 0; i < text.length;) {
    const code = text.charCodeAt(i);
    if (undo && code === 37) { // %40, and %2540 when it was encoded twice
      let from = i + 1;
      while (text.charCodeAt(from) === 50 && text.charCodeAt(from + 1) === 53 && pair(from + 2) >= 0) from += 2;
      const byte = pair(from);
      if (byte >= 0) { put(byte, i); i = from + 2; continue; }
    } else if (undo && code === 92) { // \" and \\\" (JSON inside JSON) are both a quote
      let end = i;
      while (text.charCodeAt(end) === 92) end += 1;
      const next = text.charCodeAt(end);
      if (next === 117 && pair(end + 1) >= 0 && pair(end + 3) >= 0) {
        putUnit(pair(end + 1) * 256 + pair(end + 3), i);
        i = end + 5;
        continue;
      }
      if (QUOTE_ESCAPES[next]) { put(QUOTE_ESCAPES[next], i); i = end + 1; continue; }
      if (next === 34 || next === 39 || next === 47) { put(next, i); i = end + 1; continue; }
      put(92, i);
      i = end;
      continue;
    } else if (undo && code === 38) {
      const found = ENTITIES.find(([name]) => text.startsWith(name, i));
      if (found) { put(found[1], i); i += found[0].length; continue; }
    }
    putUnit(code, i);
    i += 1;
  }
  at[size] = text.length;
  return { bytes, at, size };
}

const percentUndone = (text) => {
  try { return decodeURIComponent(text); } catch { return text; }
};
const DIGIT = new Int8Array(256).fill(-1);
for (const [index, char] of [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].entries()) DIGIT[char.charCodeAt(0)] = index;
DIGIT[45] = 62; DIGIT[95] = 63; // The form used in URLs.

// Finds many values in one pass, however they begin (Aho-Corasick): after a letter
// that does not fit, the search goes on with the longest end of what was read that
// is itself the beginning of a value. Going back to the start instead would take
// minutes for "aaaa…" in "aaaa…".
const HEAD = 64 * 1024; // Of a longer value only this much is looked for, and its whole length is hidden.
const MOST = 1024 * 1024; // Bytes of all values together. More would take too much memory.
function createIndex(needles) {
  const total = needles.reduce((sum, { bytes }) => sum + bytes.length, 1);
  const tableSize = 2 ** Math.ceil(Math.log2(total * 2 + 16)), keys = new Int32Array(tableSize).fill(-1), targets = new Int32Array(tableSize);
  const place = (key) => {
    let at = Math.imul(key, 0x9e3779b1) >>> 0 & tableSize - 1;
    while (keys[at] !== key && keys[at] !== -1) at = at + 1 & tableSize - 1;
    return at;
  };
  const step = (node, byte) => {
    const at = place(node * 256 + byte);
    return keys[at] === -1 ? 0 : targets[at];
  };
  const parent = new Int32Array(total), letter = new Uint8Array(total), depth = new Int32Array(total);
  const fail = new Int32Array(total), shorter = new Int32Array(total), ends = [];
  // Most places in a text cannot begin any value, which the first three bytes tell.
  const starts = new Uint8Array(1 << 15), slot = (a, b, c) => (a ^ b << 5 ^ c << 10) & 0x7fff;
  let size = 1, deepest = 0;
  for (const needle of needles) {
    const { bytes } = needle;
    let node = 0;
    starts[slot(fold(bytes[0]), fold(bytes[1]), fold(bytes[2]))] = 1;
    for (let i = 0; i < bytes.length; i += 1) {
      const byte = fold(bytes[i]), at = place(node * 256 + byte);
      if (keys[at] === -1) {
        keys[at] = node * 256 + byte;
        targets[at] = size;
        parent[size] = node; letter[size] = byte; depth[size] = depth[node] + 1;
        size += 1;
      }
      node = targets[at];
    }
    deepest = Math.max(deepest, depth[node]);
    const list = ends[node] ||= [];
    // Longer values are found in any letter case, so one of them stands for all.
    if (!list.length || bytes.length < EXACT_CASE) list.push(needle);
  }
  // Shallow nodes first, because each needs the result of a shallower one.
  const first = new Int32Array(deepest + 2), order = new Int32Array(size);
  for (let node = 0; node < size; node += 1) first[depth[node] + 1] += 1;
  for (let i = 1; i < first.length; i += 1) first[i] += first[i - 1];
  for (let node = 0; node < size; node += 1) order[first[depth[node]]++] = node;
  for (const node of order) {
    if (depth[node] < 2) continue;
    let from = fail[parent[node]], next;
    while (!(next = step(from, letter[node])) && from) from = fail[from];
    fail[node] = next;
    shorter[node] = ends[next] ? next : shorter[next];
  }
  const same = (bytes, from, needle) => {
    if (needle.bytes.length < EXACT_CASE)
      for (let k = 0; k < needle.bytes.length; k += 1) if (bytes[from + k] !== needle.bytes[k]) return false;
    return true;
  };
  function walk(bytes, count, visit) {
    for (let i = 0, node = 0; i < count; i += 1) {
      if (!node && (i + MIN > count || !starts[slot(fold(bytes[i]), fold(bytes[i + 1]), fold(bytes[i + 2]))])) continue;
      const byte = fold(bytes[i]);
      let next;
      while (!(next = step(node, byte)) && node) node = fail[node];
      node = next;
      if (node) visit(node, i + 1);
    }
  }
  return {
    // Calls found(start, end, label) for every stretch that is a value, or several that overlap.
    search(bytes, count, found) {
      const spans = [];
      walk(bytes, count, (node, end) => {
        for (let at = ends[node] ? node : shorter[node]; at; at = shorter[at]) {
          const hit = ends[at].find((needle) => same(bytes, end - needle.bytes.length, needle));
          if (!hit) continue;
          let start = end - hit.bytes.length, stop = Math.min(count, start + hit.length), { label, length } = hit;
          while (spans.length && spans.at(-1).stop > start) {
            const last = spans.pop();
            if (last.length >= length) ({ label, length } = last);
            start = Math.min(start, last.start); stop = Math.max(stop, last.stop);
          }
          spans.push({ start, stop, label, length });
          return;
        }
      });
      for (const { start, stop, label } of spans) found(start, stop, label);
    },
    // Adds every value that is in the text to `values`.
    collect(texts, values) {
      const reached = new Uint8Array(size);
      for (const [bytes, count] of texts) walk(bytes, count, (node) => { reached[node] = 1; });
      for (let i = size - 1; i > 0; i -= 1) {
        const node = order[i];
        if (!reached[node]) continue;
        reached[fail[node]] = 1;
        for (const { value } of ends[node] || []) values.add(value);
      }
    },
  };
}

function createFinder(secrets) {
  const needles = [];
  let longest = 0, total = 0, index = null;
  for (const { value, label } of secrets) {
    const text = String(value ?? "");
    longest = Math.max(longest, text.length);
    // A value may itself hold something that looks like an escape, so it is
    // looked for as it is, with percent signs undone, and with all of them undone.
    const forms = [];
    for (const form of new Set([text, percentUndone(text)])) for (const undo of [false, true]) {
      const { bytes: whole, size } = read(form, undo);
      if (size < MIN) continue;
      const bytes = whole.slice(0, Math.min(size, HEAD));
      if (forms.some((other) => other.length === size && Buffer.compare(other.bytes, bytes) === 0)) continue;
      forms.push({ bytes, length: size, label, value: text });
      total += bytes.length;
    }
    needles.push(...forms);
    if (total > MOST) return { longest, tooMuch: true, find: () => [], values: () => new Set() };
  }
  if (needles.length) index = createIndex(needles);
  const search = (bytes, size, found) => index.search(bytes, size, found);
  // Base64 of "name:password" holds the password at any of four offsets.
  // Calls decoded(bytes, length, where) for each; where() leads back to the text.
  function eachBase64({ bytes, at, size }, decoded) {
    const out = new Uint8Array(Math.ceil(size * 3 / 4) + 4);
    for (let from = 0; from < size;) {
      if (DIGIT[bytes[from]] < 0) { from += 1; continue; }
      let to = from;
      while (to < size && DIGIT[bytes[to]] >= 0) to += 1;
      if (to - from >= 8)
        for (let shift = 0; shift < 4; shift += 1) {
          let length = 0, bits = 0, held = 0;
          for (let i = from + shift; i < to; i += 1) {
            bits = bits << 6 | DIGIT[bytes[i]];
            held += 6;
            if (held >= 8) { held -= 8; out[length++] = bits >> held & 255; bits &= (1 << held) - 1; }
          }
          const begin = from + shift, stop = to;
          decoded(out, length, (start, end) => [at[begin + Math.floor(start / 3) * 4], at[Math.min(stop, begin + Math.ceil(end / 3) * 4)]]);
        }
      from = to;
    }
  }
  return {
    longest,
    tooMuch: false,
    // [start, end, label] of every secret in the text, in order, not overlapping.
    find(text) {
      if (!index || text.length < MIN) return [];
      const spans = [];
      const plain = read(text, false), undone = read(text, true);
      for (const { bytes, at, size } of [plain, undone])
        search(bytes, size, (start, end, label) => spans.push([at[start], at[end], label]));
      eachBase64(undone, (bytes, length, where) => search(bytes, length, (start, end, label) => spans.push([...where(start, end), label])));
      if (spans.length < 2) return spans;
      spans.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
      const result = [spans[0]];
      for (const span of spans.slice(1)) {
        const last = result.at(-1);
        if (span[0] >= last[1]) result.push(span);
        else if (span[1] > last[1]) last[1] = span[1];
      }
      return result;
    },
    // Which of the values are in one of the texts.
    values(texts) {
      const found = new Set();
      if (index) for (const text of texts) {
        const plain = read(text, false), undone = read(text, true);
        index.collect([[plain.bytes, plain.size], [undone.bytes, undone.size]], found);
        eachBase64(undone, (bytes, length) => index.collect([[bytes, length]], found));
      }
      return found;
    },
  };
}

// [{ value, label, typed }] -> a function that hides them in strings, lists and objects.
//
// typed: an AI tool made this value up itself, so it may be a guess. If it hid
// part of a real secret, the result would tell whether the guess was right. So
// where the two overlap only the real one counts, as if the guess was not there.
//
// tooMuch: there is more secret text than can be looked for. Whoever uses this has
// to stop then; a text is never handed back unchecked.
function createMasker(secrets) {
  const real = createFinder(secrets.filter(({ typed }) => !typed));
  const typed = createFinder(secrets.filter((item) => item.typed));
  const longest = Math.max(real.longest, typed.longest), tooMuch = real.tooMuch || typed.tooMuch;
  function find(text) {
    const spans = real.find(text), guesses = typed.find(text);
    if (!guesses.length) return spans;
    let at = 0;
    const apart = guesses.filter(([start, end]) => {
      while (at < spans.length && spans[at][1] <= start) at += 1;
      return at === spans.length || spans[at][0] >= end;
    });
    return [...spans, ...apart].sort((left, right) => left[0] - right[0]);
  }
  const text = (value) => {
    if (tooMuch) throw Error(TOO_MUCH_SECRET);
    const spans = find(value);
    if (!spans.length) return value;
    let result = "", from = 0;
    for (const [start, end, label] of spans) {
      result += value.slice(from, start) + label;
      from = end;
    }
    return result + value.slice(from);
  };
  const mask = (value) => {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map(mask);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [text(key), mask(item)]));
  };
  // Shortens a text without leaving half a secret at the end, where it could no
  // longer be recognised.
  mask.cut = (value, limit) => {
    if (value.length <= limit) return value;
    if (tooMuch) return value.slice(0, limit);
    const around = longest * 6 + 64, from = Math.max(0, limit - around);
    const across = find(value.slice(from, limit + around)).find(([start, end]) => from + start < limit && from + end > limit);
    return value.slice(0, across ? from + across[0] : limit);
  };
  mask.tooMuch = tooMuch;
  return mask;
}
// Which of the values are written in one of the texts, in any of their forms.
const valuesIn = (values, texts) => createFinder([...values].map((value) => ({ value, label: "" }))).values(texts);

module.exports = { TOO_MUCH_SECRET, createMasker, valuesIn };
