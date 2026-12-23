"use strict";

// What an agent may read. Two rules work together:
// 1. Places that usually hold a credential (Auth, cookies, a "password" field)
//    are replaced by [REDACTED], whatever they contain.
// 2. Values this workspace keeps secret are replaced wherever they turn up,
//    also in bodies, logs and error messages. An environment value turns into
//    the {{NAME}} it came from, so an agent still sees which variable was used.
// Nothing here may take longer than the text is long: the app waits for it.
const { directSecretValues, literal, secretName } = require("../workspace/share.mjs");
const { changesSecret } = require("../auth/config.mjs");
const { TOO_MUCH_SECRET, createMasker, valuesIn } = require("./masker.cjs");
const { mapJson, mapPairs, mapScript } = require("./scan.cjs");

const REDACTED = "[REDACTED]";
const SENSITIVE_HEADERS = new Set([
  "authorization", "proxy-authorization", "cookie", "set-cookie",
  "x-api-key", "x-auth-token", "x-access-token", "api-key",
]);
const SENSITIVE_FIELD =
  /(^|[_-])(password|passwd|token|secret|api[_-]?key|authorization|credential|signature|session[_-]?id|otp|pin)s?([_-]|$)/i;
const PLAIN_TOKEN = /(?:^|[_-])(?:page|next|prev|previous|continuation|pagination|cursor|sync)[_-]?token$/i;
// Credentials that can be recognised without knowing their field name. A run of
// token characters is taken whole first, so no pattern starts over inside it.
const RUN = /(?<![\w-])[\w-]+(?:\.[\w-]*)*/g;
const CUT_TEXTS = 4000; // Track shortens logs and bodies, so the last token may be half of one.
const BEARER = /\bBearer\s{1,20}(?!\{\{)[^\s"',}\\]{6,}/g;
const PREFIX = /(?:^|[-.])(?:(?:sk|pk|rk)[-_]|gh[pousr]_|github_pat_|glpat-|npm_|xox[abeoprs]-|AKIA|AIza)/;
function tokenStart(run, cut) {
  const enough = (at, size) => at >= 0 && (run.length - at >= size || cut);
  const jwt = run.indexOf("eyJ");
  if (enough(jwt, 13) && (run.indexOf(".", jwt) - jwt >= 13 || cut)) return jwt;
  const known = PREFIX.exec(run);
  const at = known ? known.index + (/^[-.]/.test(known[0]) ? 1 : 0) : -1;
  return enough(at, 15) ? at : -1;
}

const words = (name) => String(name || "").replace(/([a-z0-9])([A-Z])/g, "$1_$2");
function sensitiveField(name, value, kind) {
  const text = words(name);
  if (PLAIN_TOKEN.test(text)) return false;
  if (kind === "headers" && SENSITIVE_HEADERS.has(String(name).toLowerCase())) return true;
  return SENSITIVE_FIELD.test(text) || secretName(name, value, kind);
}
const maskTokens = (text) => text.replace(BEARER, "Bearer " + REDACTED).replace(RUN, (run, index) => {
  const at = tokenStart(run, text.length >= CUT_TEXTS && index + run.length === text.length);
  return at < 0 ? run : run.slice(0, at) + REDACTED;
});

// ---- Rule 1: by place ----

function redactHeaders(headers) {
  if (Array.isArray(headers))
    return headers.map((entry) => !Array.isArray(entry) || entry.length < 2
      ? entry : [entry[0], sensitiveField(entry[0], entry[1], "headers") ? REDACTED : entry[1]]);
  if (!headers || typeof headers !== "object") return headers || {};
  return Object.fromEntries(Object.entries(headers).map(([name, value]) =>
    [name, sensitiveField(name, value, "headers") ? REDACTED : value]));
}
// `hidden` is set below a name that says "secret": {"tokens": ["abc"]}. A schema
// there ({"password": {"type": "string"}}) describes the value and holds none.
const describesValue = (value) => !Array.isArray(value) && ["type", "$ref", "schema", "format"].some((key) => Object.hasOwn(value, key));
function redactObject(value, depth = 0, hidden = false) {
  if (depth > 60) return REDACTED;
  if (typeof value === "string") return hidden && literal(value) ? REDACTED : redactText(value);
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1, hidden));
  const row = value.key ?? value.name;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const secret = sensitiveField(key, item) || (key === "value" && typeof row === "string" && sensitiveField(row, item));
    if (!secret || item === null || item === "" || typeof item === "boolean") return [key, redactObject(item, depth + 1, hidden)];
    // {"token": null} and {"token": {...}} tell an agent about the shape, not the secret.
    if (typeof item === "object") return [key, redactObject(item, depth + 1, hidden || !describesValue(item))];
    return [key, literal(item) ? REDACTED : item];
  }));
}
const redactBody = (body) => body && typeof body === "object" ? redactObject(body)
  : typeof body === "string" ? redactText(body) : body;
// Values typed as {{variables}} say nothing secret and stay readable.
const hide = (kind) => ({ name, value }) => literal(value, kind) && sensitiveField(name, value, kind) ? REDACTED : undefined;
const holdsSecret = (name) => sensitiveField(name, "");
function redactUrl(value) {
  const text = String(value || "").replace(/^([a-z][a-z\d+.-]*:\/\/)[^/?#@]*@/i, `$1${REDACTED}@`);
  const at = text.indexOf("?");
  return maskTokens(at < 0 ? text : text.slice(0, at) + mapPairs(text.slice(at), hide("query")));
}
// Any text: a JSON body, also one that does not parse, a form, a log line.
const ASSIGNED = /(?<![\w-])([\w-]{1,64})=([^\s&"',;<>()[\]{}]{3,})/g;
function redactText(value) {
  const text = mapJson(String(value ?? ""), hide(), holdsSecret);
  return maskTokens(text.replace(ASSIGNED, (all, name, item) =>
    hide()({ name, value: item }) === undefined ? all : `${name}=${REDACTED}`));
}
// Script source: a credential written straight into the code.
const isScriptSecret = ({ name, value }) =>
  literal(value, "headers") && !/^\s*(?:bearer|basic|token|digest)\s*$/i.test(value) && sensitiveField(name, value, "headers");
const redactScript = (source) =>
  maskTokens(mapScript(String(source || ""), (found) => isScriptSecret(found) ? REDACTED : undefined));
function redactCookies(value) {
  if (!Array.isArray(value)) return [];
  return value.map((cookie) => typeof cookie === "string" ? REDACTED
    : cookie && typeof cookie === "object" ? { ...cookie, value: REDACTED } : cookie);
}
// Track's records, for an agent. `mask` hides the values that are secret now.
//
// A record made by this version keeps the values that were secret when it was
// made ("hidden", see runner/send.cjs), so they stay hidden after a restart and after
// a key is replaced. Older records do not say what was secret in them. Those are
// shown without what only the values could tell: body, script logs, query values
// and all but a few headers.
const PLAIN_HEADERS = new Set(["accept", "accept-encoding", "accept-language", "age", "allow", "cache-control", "connection", "content-encoding",
  "content-language", "content-length", "content-type", "date", "expires", "last-modified", "retry-after", "server", "transfer-encoding", "vary"]);
const maskers = new Map(), MOST_KEPT = 4 * 1024 * 1024;
let kept = 0;
function maskerOf(hidden, isTyped) {
  const secrets = hidden.map(([value, label]) => ({ value, label, typed: isTyped(value) })), key = JSON.stringify(secrets);
  if (!maskers.has(key)) {
    if (maskers.size > 50 || kept + key.length > MOST_KEPT) { maskers.clear(); kept = 0; }
    maskers.set(key, createMasker(secrets));
    kept += key.length;
  }
  return maskers.get(key);
}
const isOldRecord = (entry) => !Array.isArray(entry?.hidden);
const OLD_RECORD = "Recorded before Free Rider kept track of what is secret in a record, so its body and logs are not shown. Send the request again to read them.";
const TOO_MUCH = "This record holds more secret text than Free Rider can check, so its body and logs are not shown.";
function strictUrl(value) {
  let url;
  try { url = new URL(redactUrl(value)); } catch { return ""; }
  const path = url.pathname.split("/").map((part) => part.length < 20 && !/%/.test(part) ? part : REDACTED).join("/");
  const names = [...url.searchParams.keys()].map((name) => `${name.length < 20 ? name : REDACTED}=${REDACTED}`);
  return url.origin + path + (names.length ? "?" + names.join("&") : "");
}
// isTyped(value): an AI tool made this value up (see createMasker).
function redactNetworkEntry(entry, mask = (value) => value, isTyped = mask.isTyped || (() => false)) {
  const { hidden, ...safe } = structuredClone(entry || {});
  const own = isOldRecord(entry) ? (value) => value : maskerOf(hidden, isTyped);
  const old = isOldRecord(entry) || own.tooMuch, request = safe.request || {};
  // The hash would let somebody try out what a hidden part of the body is.
  const { bodyHash: _hash, ...response } = safe.response || {};
  const headers = (value) => old
    ? Object.fromEntries(Object.entries(value || {}).map(([name, item]) => [name, PLAIN_HEADERS.has(name.toLowerCase()) ? item : REDACTED]))
    : redactHeaders(value);
  // The values are hidden first: a place that looks harmless may hold one too.
  const clean = (value) => mask(own.tooMuch ? value : own(value));
  safe.request = { ...request, url: clean(old ? strictUrl(request.url) : redactUrl(request.url)),
    headers: clean(headers(request.headers)), body: old ? "" : redactBody(clean(request.body)) };
  safe.response = { ...response, headers: clean(headers(response.headers)), body: old ? "" : redactBody(clean(response.body)),
    ...(response.error ? { error: old ? REDACTED : redactText(clean(response.error)) } : {}) };
  safe.name = clean(old && /:\/\//.test(safe.name || "") ? strictUrl(safe.name) : redactUrl(safe.name));
  safe.cookies = {
    request: redactCookies(safe.cookies?.request),
    current: redactCookies(safe.cookies?.current),
    setCookie: redactCookies(safe.cookies?.setCookie),
  };
  if (safe.logs) safe.logs = old ? [] : safe.logs.map((line) => redactText(clean(line)));
  if (safe.scriptError) safe.scriptError = old ? REDACTED : redactText(clean(safe.scriptError));
  if (old) safe.note = own.tooMuch ? TOO_MUCH : OLD_RECORD;
  safe.sensitiveFieldsRedacted = true;
  return safe;
}

// A Git diff also shows what was committed long ago, and nothing tells which of
// that was secret. Only lines of fields that never hold a value are shown whole.
const DIFF_FIELDS = new Set(["id", "version", "title", "name", "path", "group", "method", "type", "bodyType", "key", "in", "mode", "status",
  "enabled", "required", "requestId", "responseMode", "contentType", "scenarioId", "stopOnFailure", "summary", "operationId"]);
function redactDiff(diff) {
  return String(diff || "").split("\n").map((line) => {
    if (/^(?:diff --git |index |--- |\+\+\+ |new file|deleted file|similarity|rename |Binary |\\ )/.test(line)) return line;
    if (line.startsWith("@@")) return line.slice(0, line.indexOf("@@", 2) + 2);
    if (line.length > 20000) return line[0] + " " + REDACTED;
    const [, before, name, value, comma] = /^([ +-]\s*)"((?:[^"\\]|\\.)*)":\s(.*?)(,?)$/.exec(line) || [];
    if (name === undefined) return /^[ +-]?[\s[\]{},]*$/.test(line) ? line : line.slice(0, 1) + line.slice(1).replace(/\S.*/, REDACTED);
    if (/^[[{][\]}]?$|^(?:true|false|null)$/.test(value)) return line;
    if (DIFF_FIELDS.has(name) && value.length < 200) return before + `"${name}": ` + maskTokens(value) + comma;
    if (name === "url" && value[0] === '"') return before + `"url": "${redactUrl(value.slice(1, -1)).replace(/[^/]{20,}/g, (part) => /\{\{/.test(part) ? part : REDACTED)}"` + comma;
    return before + `"${name}": ${literal(value.replace(/^"|"$/g, "")) ? `"${REDACTED}"` : value}` + comma;
  }).join("\n");
}

// ---- What an agent reads and writes back ----

const ROWS = ["headers", "query", "vars", "form"];
const AUTH_URLS = ["authUrl", "tokenUrl"];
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
  for (const key of AUTH_URLS) if (safe.authConfig?.[key]) safe.authConfig[key] = redactUrl(safe.authConfig[key]);
  if (typeof safe.url === "string") safe.url = redactUrl(safe.url);
  if (typeof safe.body === "string") safe.body = redactText(safe.body);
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
      if (saved.authConfig?.[key] && !(key === "password" && changesSecret(saved.authConfig, patch.authConfig.type))) patch.authConfig[key] = saved.authConfig[key];
      else throw Error(`authConfig.${key} ${KEEP_HINT}`);
    }
  for (const key of AUTH_URLS)
    if (String(patch.authConfig?.[key] ?? "").includes(REDACTED)) {
      if (patch.authConfig[key] !== redactUrl(saved.authConfig?.[key])) throw Error(`authConfig.${key} ${KEEP_HINT}`);
      patch.authConfig[key] = saved.authConfig[key];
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
  if (next === redactText(saved)) return saved;
  const hidden = new Map();
  mapJson(saved, (found) => {
    if (hide()(found) !== undefined) hidden.set(found.name, [...(hidden.get(found.name) || []), found.value]);
  }, holdsSecret);
  return mapJson(next, ({ name, value }) => value === REDACTED ? hidden.get(name)?.shift() : undefined, holdsSecret);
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

const plainText = (value) => {
  if (!value.includes("\\")) return value;
  try { return JSON.parse(`"${value}"`); } catch { return value; }
};
// Credentials typed straight into requests, folders and scripts, by the same
// rules that hide them in place: once known, a value is hidden everywhere.
function typedSecrets(collection) {
  const found = new Set(directSecretValues(collection));
  for (const target of [collection, ...(collection.folders || []), ...(collection.requests || [])]) {
    for (const kind of ROWS)
      for (const { key, value } of Array.isArray(target[kind]) ? target[kind].filter(Boolean)
        : Object.entries(target[kind] || {}).map(([key, value]) => ({ key, value })))
        if (hideRow(kind, key, value) === REDACTED && value !== REDACTED) found.add(value);
    mapJson(String(target.body || ""), (item) => { if (hide()(item) !== undefined) found.add(plainText(item.value)); }, holdsSecret);
  }
  for (const source of [collection.interceptors?.before, collection.interceptors?.after])
    mapScript(String(source || ""), (item) => { if (isScriptSecret(item)) found.add(item.value); });
  return found;
}
// [{ value, label, name }] for everything this workspace keeps secret.
// tokens: what OAuth logins returned.
function workspaceSecrets(state, { captured = [], cookies = [], tokens = [] } = {}) {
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
  // `field`: where it was in the response. A "pin" stays one under another name.
  for (const { name, value, field, agent, scope } of captured)
    add(hiddenValue(name, value) || (field ? hiddenValue(field, value) : ""), `{{${name}}}`, { kind: "captured", agent: agent === true, scope });
  for (const cookie of cookies)
    if (String(cookie?.value || "").length >= 8) add(String(cookie.value), REDACTED, { kind: "cookie" });
  for (const token of tokens) if (token.length >= 3) add(token, REDACTED, { kind: "token" });
  return secrets;
}
// OAuth tokens may never be seen in what is kept. They are looked for as they are.
const tokenMask = (tokens) => createMasker(tokens.map((value) => ({ value, label: REDACTED })));

module.exports = {
  REDACTED,
  TOO_MUCH_SECRET,
  isOldRecord,
  sensitiveField,
  redactHeaders,
  redactBody,
  redactText,
  redactUrl,
  redactCookies,
  redactDiff,
  redactNetworkEntry,
  redactSettings,
  restoreSettings,
  redactScript,
  plainAddress,
  hiddenValue,
  workspaceSecrets,
  createMasker,
  tokenMask,
  valuesIn,
};
