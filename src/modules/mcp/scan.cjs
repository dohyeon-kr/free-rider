"use strict";

// Reads JSON, scripts and forms for values that sit under a telling name.
// Bodies need not be valid: they can be cut off, hold {{variables}}, or carry
// JSON as text inside JSON. Each function goes over the text once. A pattern
// that starts again from every character would stop the app on a large body.

const DEPTH = 8;
const isSpace = (code) => code === 32 || code === 9 || code === 10 || code === 13;
function skipSpace(text, index) {
  while (isSpace(text.charCodeAt(index))) index += 1;
  return index;
}
function slashesBefore(text, index, from) {
  let count = 0;
  while (index - 1 - count >= from && text.charCodeAt(index - 1 - count) === 92) count += 1;
  return count;
}
// Inside JSON text that was itself put in a string, a quote is written \".
// `depth` is how many backslashes belong to the quotes of this text.
function readString(text, open, depth) {
  const from = open + 1;
  for (let quote = text.indexOf('"', from); quote >= 0; quote = text.indexOf('"', quote + 1)) {
    const slashes = slashesBefore(text, quote, from);
    if (slashes <= depth ? slashes === depth : slashes % (2 * (depth + 1)) === depth)
      return { from, to: quote - depth, after: quote + 1 };
  }
  return { from, to: text.length, after: text.length };
}
function plainName(text) {
  if (!text.includes("\\")) return text;
  try { return JSON.parse(`"${text}"`); } catch { return text.replace(/\\/g, ""); }
}

// Calls visit({ name, value, text }) for every value with a name. `text` is true
// for a string. What it returns takes the value's place; undefined keeps it.
// Every string below a name for which holds(name) is true gets that name.
function mapJson(source, visit, holds = () => false, level = 0) {
  if (!source.includes('"')) return source;
  let result = "", copied = 0, index = 0, name = null, rowName = null;
  const hidden = []; // Open brackets below a name that says "secret".
  const replace = (from, to, value) => {
    result += source.slice(copied, from) + value;
    copied = to;
  };
  const gap = (from, to) => {
    for (let i = from; i < to; i += 1) {
      const code = source.charCodeAt(i);
      if (code === 91 || code === 123) { if (hidden.length) hidden.push(hidden.at(-1)); }
      else if (code === 93 || code === 125) { hidden.pop(); if (code === 125) rowName = null; }
    }
  };
  while (index < source.length) {
    const quote = source.indexOf('"', index);
    if (quote < 0) break;
    gap(index, quote);
    const depth = slashesBefore(source, quote, index);
    const string = readString(source, quote, depth);
    const content = source.slice(string.from, string.to);
    index = string.after;
    const colon = skipSpace(source, index);
    if (name === null && source.charCodeAt(colon) === 58) {
      name = plainName(content);
      const start = skipSpace(source, colon + 1);
      index = start;
      const code = source.charCodeAt(start);
      if (code === 34 || code === 92) continue; // Its string comes next.
      if (code === 91 || code === 123) { // The rest is found as it goes.
        if (!hidden.length && holds(name)) { hidden.push(name); index = start + 1; }
      } else if (code === 45 || code >= 48 && code <= 57) {
        let end = start + 1;
        while (/[\w.+-]/.test(source[end] || "")) end += 1;
        const next = visit({ name: hidden.at(-1) ?? name, value: source.slice(start, end), text: false });
        if (next !== undefined) { const edge = "\\".repeat(depth) + '"'; replace(start, end, edge + next + edge); }
        index = end;
      }
      name = null;
      continue;
    }
    // {"key": "X-Api-Key", "value": "..."}: the first names the second.
    const own = hidden.at(-1) ?? (name === "value" && rowName !== null ? rowName : name);
    if (name === "key" || name === "name") rowName = plainName(content);
    name = null;
    const next = own === null ? undefined : visit({ name: own, value: content, text: true });
    if (next !== undefined) replace(string.from, string.to, next);
    else if (content.includes('"')) {
      const inside = level < DEPTH ? mapJson(content, visit, holds, level + 1) : "";
      if (inside !== content) replace(string.from, string.to, inside);
    }
  }
  return result + source.slice(copied);
}

// A credential written straight into code: x.set("name", "value"), name = "value"
// or name: "value". Calls visit({ name, value }) like mapJson.
const BEFORE_LITERAL = /(?:\.set\(\s{0,20}["'`]([\w-]{1,100})["'`]\s{0,20},|(?<![\w$-])([A-Za-z_$][\w$-]{0,100})["'`]?\s{0,20}[:=])\s{0,20}$/;
function mapScript(source, visit) {
  let result = "", copied = 0;
  const open = {}; // Up to where a quote of this kind is known not to close.
  for (let index = 0; index < source.length; index += 1) {
    const quote = source[index];
    if (quote !== '"' && quote !== "'" && quote !== "`" || index < open[quote]) continue;
    let end = index + 1;
    while (end < source.length && source[end] !== quote && source[end] !== "\n") end += source[end] === "\\" ? 2 : 1;
    if (source[end] !== quote) { open[quote] = end; continue; }
    const before = BEFORE_LITERAL.exec(source.slice(Math.max(0, index - 160), index));
    const next = before ? visit({ name: before[1] || before[2], value: source.slice(index + 1, end) }) : undefined;
    if (next !== undefined) {
      result += source.slice(copied, index + 1) + next;
      copied = end;
    }
    index = end;
  }
  return result + source.slice(copied);
}

// a=1&b=2, with or without what comes before the "?".
function mapPairs(text, visit) {
  return text.split(/([?&#])/).map((part) => {
    const equals = part.indexOf("=");
    if (equals < 1 || equals === part.length - 1) return part;
    let name = part.slice(0, equals);
    try { name = decodeURIComponent(name.replace(/\+/g, " ")); } catch {}
    const next = visit({ name, value: part.slice(equals + 1) });
    return next === undefined ? part : part.slice(0, equals + 1) + next;
  }).join("");
}

module.exports = { mapJson, mapScript, mapPairs };
