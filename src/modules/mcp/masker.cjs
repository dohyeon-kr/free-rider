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

function createFinder(secrets) {
  // The first three bytes of every value, then a tree of the bytes after them,
  // so many values that begin alike cost no more than one.
  const starts = new Uint8Array(1 << 15), roots = new Map();
  const slot = (a, b, c) => (a ^ b << 5 ^ c << 10) & 0x7fff;
  let longest = 0;
  for (const { value, label } of secrets) {
    const text = String(value ?? "");
    longest = Math.max(longest, text.length);
    // A value may itself hold something that looks like an escape, so it is
    // looked for as it is, with percent signs undone, and with all of them undone.
    for (const form of new Set([text, percentUndone(text)])) for (const undo of [false, true]) {
      const { bytes, size } = read(form, undo);
      if (size < MIN) continue;
      const needle = bytes.slice(0, size), [a, b, c] = [fold(needle[0]), fold(needle[1]), fold(needle[2])];
      starts[slot(a, b, c)] = 1;
      const id = a << 16 | b << 8 | c;
      if (!roots.has(id)) roots.set(id, { next: new Map(), ends: [] });
      let node = roots.get(id);
      for (let i = MIN; i < size; i += 1) {
        const byte = fold(needle[i]);
        if (!node.next.has(byte)) node.next.set(byte, { next: new Map(), ends: [] });
        node = node.next.get(byte);
      }
      node.ends.push({ needle, label });
    }
  }
  const matches = (bytes, from, { needle }) => {
    if (needle.length < EXACT_CASE)
      for (let k = 0; k < needle.length; k += 1) if (bytes[from + k] !== needle[k]) return false;
    return true;
  };

  // Calls found(start, end, label) for every secret in the first `size` bytes.
  function search(bytes, size, found) {
    if (!roots.size) return;
    for (let i = 0; i + MIN <= size;) {
      const a = fold(bytes[i]), b = fold(bytes[i + 1]), c = fold(bytes[i + 2]);
      let hit = null;
      if (starts[slot(a, b, c)])
        for (let node = roots.get(a << 16 | b << 8 | c), k = i + MIN; node; node = k < size ? node.next.get(fold(bytes[k])) : undefined, k += 1)
          if (node.ends.length) hit = node.ends.find((end) => matches(bytes, i, end)) || hit;
      if (hit) found(i, i + hit.needle.length, hit.label);
      i += hit ? hit.needle.length : 1;
    }
  }
  // Base64 of "name:password" holds the password at any of four offsets.
  function searchBase64({ bytes, at, size }, found) {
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
          search(out, length, (start, end, label) => {
            const first = from + shift + Math.floor(start / 3) * 4, last = Math.min(to, from + shift + Math.ceil(end / 3) * 4);
            found(at[first], at[last], label);
          });
        }
      from = to;
    }
  }
  return {
    longest,
    // [start, end, label] of every secret in the text, in order, not overlapping.
    find(text) {
      if (!roots.size || text.length < MIN) return [];
      const spans = [];
      const plain = read(text, false), undone = read(text, true);
      for (const { bytes, at, size } of [plain, undone])
        search(bytes, size, (start, end, label) => spans.push([at[start], at[end], label]));
      searchBase64(undone, (start, end, label) => spans.push([start, end, label]));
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
  };
}

// [{ value, label }] -> a function that hides them in strings, lists and objects.
function createMasker(secrets) {
  const finder = createFinder(secrets);
  const text = (value) => {
    const spans = finder.find(value);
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
    const around = Math.min(16384, finder.longest * 6 + 64), from = Math.max(0, limit - around);
    const across = finder.find(value.slice(from, limit + around)).find(([start, end]) => from + start < limit && from + end > limit);
    return value.slice(0, across ? from + across[0] : limit);
  };
  return mask;
}

module.exports = { createMasker };
