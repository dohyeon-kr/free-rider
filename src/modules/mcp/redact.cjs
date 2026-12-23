"use strict";

// What an agent may read. Two rules work together:
// 1. Places that usually hold a credential (Auth, cookies, a "password" field)
//    are replaced by [REDACTED], whatever they contain.
// 2. Values this workspace keeps secret are replaced wherever they turn up,
//    also in bodies, logs and error messages. An environment value turns into
//    the {{NAME}} it came from, so an agent still sees which variable was used.
const { directSecretValues, literal, secretName } = require("../workspace/share.mjs");

const REDACTED = "[REDACTED]";
const SENSITIVE_HEADERS = new Set([
  "authorization", "proxy-authorization", "cookie", "set-cookie",
  "x-api-key", "x-auth-token", "x-access-token", "api-key",
]);
const SENSITIVE_FIELD =
  /(^|[_-])(password|passwd|token|secret|api[_-]?key|authorization|credential|signature|session[_-]?id|otp|pin)s?([_-]|$)/i;
const PLAIN_TOKEN = /(?:^|[_-])(?:page|next|prev|previous|continuation|pagination|cursor|sync)[_-]?token$/i;
// Credentials that can be recognised without knowing their field name.
const TOKEN_TEXT =
  /\bBearer\s+(?!\{\{)[^\s"',}]{6,}|\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

const words = (name) => String(name || "").replace(/([a-z0-9])([A-Z])/g, "$1_$2");
function sensitiveField(name, value, kind) {
  const text = words(name);
  if (PLAIN_TOKEN.test(text)) return false;
  if (kind === "headers" && SENSITIVE_HEADERS.has(String(name).toLowerCase())) return true;
  return SENSITIVE_FIELD.test(text) || secretName(name, value, kind);
}
const maskTokens = (text) => text.replace(TOKEN_TEXT, (found) =>
  /^Bearer\s/.test(found) ? "Bearer " + REDACTED : REDACTED);

// ---- Rule 1: by place ----

function redactHeaders(headers) {
  if (Array.isArray(headers))
    return headers.map((entry) => !Array.isArray(entry) || entry.length < 2
      ? entry : [entry[0], sensitiveField(entry[0], entry[1], "headers") ? REDACTED : entry[1]]);
  if (!headers || typeof headers !== "object") return headers || {};
  return Object.fromEntries(Object.entries(headers).map(([name, value]) =>
    [name, sensitiveField(name, value, "headers") ? REDACTED : value]));
}
function redactObject(value, depth = 0) {
  if (depth > 60) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1));
  if (typeof value === "string") return maskTokens(value);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    // {"token": null} and {"token": {...}} tell an agent about the shape, not the secret.
    sensitiveField(key, item) && item !== null && typeof item !== "object" && item !== ""
      ? REDACTED : redactObject(item, depth + 1),
  ]));
}
function redactBody(body) {
  if (body && typeof body === "object") return redactObject(body);
  if (typeof body !== "string") return body;
  const start = body.trimStart()[0];
  if (start === "{" || start === "[") {
    try {
      return JSON.stringify(redactObject(JSON.parse(body)), null, 2);
    } catch {}
  }
  return maskText(body);
}
function maskPairs(text, kind) {
  // Values typed as {{variables}} say nothing secret and stay readable.
  return text.replace(/([?&]|^)([^=&#?\s]+)=([^&#\s]*)/g, (all, before, name, value) => {
    let plain = name;
    try { plain = decodeURIComponent(name); } catch {}
    return value && literal(value) && sensitiveField(plain, value, kind)
      ? `${before}${name}=${REDACTED}` : all;
  });
}
function redactUrl(value) {
  const text = String(value || "").replace(/^([a-z][a-z\d+.-]*:\/\/)[^/?#@]*@/i, `$1${REDACTED}@`);
  const at = text.indexOf("?");
  return maskTokens(at < 0 ? text : text.slice(0, at) + maskPairs(text.slice(at), "query"));
}
// JSON-like text that need not parse, such as a body with {{variables}} in it.
const JSON_PAIR = /("((?:[^"\\]|\\.)*)"\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d[\w.+-]*)/g;
function maskText(text) {
  const masked = String(text).replace(JSON_PAIR, (all, before, name, value) => {
    const plain = value[0] === '"' ? value.slice(1, -1) : value;
    return literal(plain) && sensitiveField(name, plain) ? `${before}"${REDACTED}"` : all;
  });
  return maskTokens(/^[^\s=&{[<]+=/.test(masked) ? maskPairs(masked) : masked);
}
// Script source: a credential written straight into the code.
const SCRIPT_VALUE = /((?:\.set\(\s*["'`]([\w-]+)["'`]\s*,|\b([A-Za-z_$][\w$-]*)["']?\s*[:=])\s*)(["'`])((?:(?!\4)[^\\\n]|\\.)*)\4/g;
const isScriptSecret = (name, value) =>
  literal(value, "headers") && !/^\s*(?:bearer|basic|token|digest)\s*$/i.test(value) && sensitiveField(name, value, "headers");
function redactScript(source) {
  return maskTokens(String(source || "").replace(SCRIPT_VALUE, (all, before, key, name, quote, value) =>
    isScriptSecret(key || name, value) ? `${before}${quote}${REDACTED}${quote}` : all));
}
function redactCookies(value) {
  if (!Array.isArray(value)) return [];
  return value.map((cookie) => typeof cookie === "string" ? REDACTED
    : cookie && typeof cookie === "object" ? { ...cookie, value: REDACTED } : cookie);
}
function redactNetworkEntry(entry) {
  const safe = structuredClone(entry || {});
  safe.request = {
    ...(safe.request || {}),
    url: redactUrl(safe.request?.url),
    headers: redactHeaders(safe.request?.headers),
    body: redactBody(safe.request?.body),
  };
  safe.response = {
    ...(safe.response || {}),
    headers: redactHeaders(safe.response?.headers),
    body: redactBody(safe.response?.body),
  };
  safe.cookies = {
    request: redactCookies(safe.cookies?.request),
    current: redactCookies(safe.cookies?.current),
    setCookie: redactCookies(safe.cookies?.setCookie),
  };
  if (safe.logs) safe.logs = safe.logs.map((line) => maskText(line));
  safe.sensitiveFieldsRedacted = true;
  return safe;
}

// ---- What an agent reads and writes back ----

const ROWS = ["headers", "query", "vars", "form"];
const hideRow = (kind, key, value) =>
  typeof value === "string" && literal(value, kind) && sensitiveField(key, value, kind) ? REDACTED : value;
function redactSettings(target) {
  const safe = structuredClone(target);
  for (const kind of ROWS) {
    const rows = safe[kind];
    if (Array.isArray(rows))
      for (const row of rows) { if (row) row.value = hideRow(kind, row.key, row.value); }
    else for (const key of Object.keys(rows || {})) rows[key] = hideRow(kind, key, rows[key]);
  }
  for (const key of ["token", "password"])
    if (safe.authConfig && literal(safe.authConfig[key])) safe.authConfig[key] = REDACTED;
  if (typeof safe.url === "string") safe.url = redactUrl(safe.url);
  if (typeof safe.body === "string") safe.body = maskText(safe.body);
  if (safe.baseline) safe.baseline = redactSettings(safe.baseline);
  return safe;
}

const KEEP_HINT =
  `contains ${REDACTED}, which hides a value Free Rider keeps secret. Leave this field out to keep the saved value, or write a {{VARIABLE}} instead.`;
// An agent often edits what it has just read. Put hidden values back from the
// saved request instead of storing the word [REDACTED] over them.
function restoreSettings(patch, saved = {}) {
  for (const kind of ROWS) {
    const rows = patch[kind];
    if (!rows) continue;
    const before = Array.isArray(saved[kind]) ? saved[kind]
      : Object.entries(saved[kind] || {}).map(([key, value]) => ({ key, value }));
    const old = (key) => {
      const found = before.find((row) => String(row?.key).toLowerCase() === String(key).toLowerCase());
      if (!found) throw Error(`${kind} ${key} ${KEEP_HINT}`);
      return found.value;
    };
    if (Array.isArray(rows))
      for (const row of rows) { if (row?.value === REDACTED) row.value = old(row.key); }
    else for (const key of Object.keys(rows)) if (rows[key] === REDACTED) rows[key] = old(key);
  }
  for (const key of ["token", "password"])
    if (patch.authConfig?.[key] === REDACTED) {
      if (saved.authConfig?.[key]) patch.authConfig[key] = saved.authConfig[key];
      else throw Error(`authConfig.${key} ${KEEP_HINT}`);
    }
  if (typeof patch.url === "string" && patch.url.includes(REDACTED)) {
    if (patch.url !== redactUrl(saved.url)) throw Error(`url ${KEEP_HINT}`);
    patch.url = saved.url;
  }
  if (typeof patch.body === "string" && patch.body.includes(REDACTED))
    patch.body = restoreBody(patch.body, String(saved.body || ""));
  if (JSON.stringify(patch).includes(REDACTED)) throw Error(`This change ${KEEP_HINT}`);
  return patch;
}
function restoreBody(next, saved) {
  if (next === maskText(saved)) return saved;
  const hidden = new Map();
  for (const [, , name, value] of saved.matchAll(JSON_PAIR)) {
    const plain = value[0] === '"' ? value.slice(1, -1) : value;
    if (literal(plain) && sensitiveField(name, plain)) hidden.set(name, [...(hidden.get(name) || []), value]);
  }
  return next.replace(JSON_PAIR, (all, before, name, value) =>
    value === `"${REDACTED}"` && hidden.get(name)?.length ? before + hidden.get(name).shift() : all);
}

// ---- Rule 2: by value ----

// An address is shown, because an agent must see where a request went. A long
// or odd path part (a webhook URL) can itself be the key, so that is hidden.
function plainAddress(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  return /^(https?|wss?):$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash &&
    url.pathname.split("/").every((part) => part.length < 20);
}
function hiddenValue(name, raw) {
  const value = String(raw ?? "").trim();
  if (!value || plainAddress(value)) return "";
  if (sensitiveField(name, value)) return value.length >= 3 ? value : "";
  // Short words and numbers also occur everywhere else; hiding them would
  // make every response unreadable.
  return value.length >= 6 && !/^-?[\d.,]+$/.test(value) ? value : "";
}
const tokenLike = (value) => /^[^\s]{20,}$/.test(value) || new RegExp(TOKEN_TEXT.source).test(value);

// Credentials typed straight into requests, folders and scripts, by the same
// rules that hide them in place: once known, a value is hidden everywhere.
function typedSecrets(collection) {
  const found = new Set(directSecretValues(collection));
  for (const target of [collection, ...(collection.folders || []), ...(collection.requests || [])]) {
    for (const kind of ROWS)
      for (const { key, value } of Array.isArray(target[kind]) ? target[kind].filter(Boolean)
        : Object.entries(target[kind] || {}).map(([key, value]) => ({ key, value })))
        if (hideRow(kind, key, value) === REDACTED && value !== REDACTED) found.add(value);
    for (const [, , name, value] of String(target.body || "").matchAll(JSON_PAIR)) {
      const plain = value[0] === '"' ? value.slice(1, -1) : value;
      if (literal(plain) && sensitiveField(name, plain)) found.add(plain);
    }
  }
  for (const source of [collection.interceptors?.before, collection.interceptors?.after])
    for (const [, , key, name, , value] of String(source || "").matchAll(SCRIPT_VALUE))
      if (isScriptSecret(key || name, value)) found.add(value);
  return found;
}
// [{ value, label, name }] for everything this workspace keeps secret.
function workspaceSecrets(state, { captured = [], cookies = [] } = {}) {
  const secrets = [];
  const add = (value, label, extra = {}) => { if (value) secrets.push({ value, label, ...extra }); };
  for (const collection of state?.collections || []) {
    for (const environment of collection.environments || [])
      for (const [name, value] of Object.entries(environment.values || {}))
        add(hiddenValue(name, value), `{{${name}}}`, { kind: "environment" });
    for (const value of typedSecrets(collection)) {
      // "Bearer abc" and "sid=abc; theme=dark" also hide the part that matters.
      const parts = [value, value.replace(/^\s*[A-Za-z-]+\s+/, ""), ...value.split(/;\s*/).map((part) => part.replace(/^[^=]*=/, ""))];
      for (const part of new Set(parts.map((item) => item.trim())))
        if (part.length >= 3 && !part.includes("{{")) add(part, REDACTED, { kind: "literal" });
    }
  }
  for (const { name, value, origin } of captured)
    if (String(value).length >= 3 && (sensitiveField(name, value) || tokenLike(String(value))))
      add(String(value), `{{${name}}}`, { kind: "captured", origin });
  for (const cookie of cookies)
    if (String(cookie?.value || "").length >= 8) add(String(cookie.value), REDACTED, { kind: "cookie" });
  return secrets;
}
// The forms a value takes on its way: in a URL, in JSON, in Basic Auth.
function forms(value) {
  const base64 = Buffer.from(value).toString("base64");
  return [value, encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, "+"),
    JSON.stringify(value).slice(1, -1), ...(value.length >= 6 ? [base64, base64.replace(/=+$/, ""),
      base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")] : [])];
}
function createMasker(secrets) {
  const needles = new Map();
  for (const { value, label } of secrets)
    for (const form of forms(value)) if (!needles.has(form)) needles.set(form, label);
  const list = [...needles].sort((a, b) => b[0].length - a[0].length);
  const text = (value) => {
    let next = value;
    for (const [needle, label] of list) if (next.includes(needle)) next = next.split(needle).join(label);
    return next;
  };
  const mask = (value) => {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map(mask);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [text(key), mask(item)]));
  };
  return mask;
}
function secretsIn(text, secrets) {
  return secrets.filter(({ value }) => forms(value).some((form) => text.includes(form)));
}

module.exports = {
  REDACTED,
  sensitiveField,
  redactHeaders,
  redactBody,
  redactUrl,
  redactCookies,
  redactNetworkEntry,
  redactSettings,
  restoreSettings,
  maskText,
  redactScript,
  plainAddress,
  workspaceSecrets,
  createMasker,
  secretsIn,
};
