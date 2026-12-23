// What may leave this computer in an exported file or a Git repository.
// Environment values never do. Credentials typed directly into a request are
// left out as well, unless the user explicitly asks to include them.
import { tr } from "../../i18n.mjs";

const SECRET_NAME = /(?:^|[_-])(?:password|passwd|pwd|passphrase|token|secret|authorization|credentials?|(?:api|auth|access|private|secret|service|functions|subscription)[_-]?key)$/i;
// These end in "token" but only mark a page or guard one form submission.
const PLAIN_TOKEN = /(?:^|[_-])(?:page|next|prev|previous|continuation|pagination|cursor|sync|csrf|xsrf|idempotency)[_-]?token$/i;
const SECRET_HEADERS = new Set(["cookie", "set-cookie", "authorization", "proxy-authorization"]);
const SIGNATURE = /(?:^|[_-])(?:sig|signature)$/i; // Signed URLs, for example Azure SAS.

export function secretName(name, value, kind) {
  const text = String(name || "").trim();
  if (kind === "headers" && SECRET_HEADERS.has(text.toLowerCase())) return true;
  const words = text.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  if (PLAIN_TOKEN.test(words)) return false;
  if (SECRET_NAME.test(words) || (kind === "query" && SIGNATURE.test(words))) return true;
  // "key" alone is usually an ordinary field. Some APIs (Google) put an API key
  // there, so it counts only when the value looks like one.
  return /^key$/i.test(text) && /^(?=.*\d)(?=.*[a-z])[\w-]{20,}$/i.test(String(value ?? "").trim());
}

// True when something other than {{variables}} is written in the value.
export function literal(value, kind) {
  let text = String(value ?? "");
  if (!/\{\{[^{}]+\}\}/.test(text)) return text.trim() !== "";
  // "Bearer {{token}}" and "sid={{sid}}" hold no secret themselves.
  if (kind === "headers") text = text.replace(/^\s*[A-Za-z-]+\s+/, "").replace(/(?<![\w.-])[\w.-]+=(?="?\{\{)/g, "");
  return /[\p{L}\p{N}]/u.test(text.replace(/\{\{[^{}]+\}\}/g, " "));
}

export function shareableEnvironments(environments = []) {
  return environments.map((e) => ({
    id: e.id,
    name: e.name,
    values: Object.fromEntries(Object.keys(e.values).sort().map((k) => [k, ""])),
  }));
}

function visitRows(value, kind, found) {
  if (Array.isArray(value)) {
    for (const row of value)
      if (secretName(row?.key, row?.value, kind) && literal(row.value, kind)) found(row.key, () => { row.value = ""; }, row.value);
  } else {
    for (const [key, item] of Object.entries(value || {}))
      if (secretName(key, item, kind) && literal(item, kind)) found(key, () => { value[key] = ""; }, item);
  }
}

function visitSecrets(collection, found) {
  const places = [
    [tr("컬렉션"), collection],
    ...(collection.folders || []).map((folder) => [tr`폴더 ${folder.path}`, folder]),
    ...(collection.requests || []).map((request) => [tr`요청 ${request.name || request.url}`, request]),
  ];
  for (const [place, target] of places) {
    const auth = target.authConfig;
    // Values left behind after switching the Auth type are still written to the file.
    for (const [key, label] of [["token", "Bearer Token"], ["password", auth?.grantType === undefined ? tr("Basic Auth 비밀번호") : "Client Secret"]])
      if (auth && literal(auth[key])) found(place, tr`Auth의 ${label}`, () => { auth[key] = ""; }, auth[key]);
    for (const [prop, label] of [["headers", "Header"], ["query", "Param"], ["vars", tr("변수")], ["form", "Form"]])
      visitRows(target[prop], prop, (key, clear, value) => found(place, label + " " + key, clear, value));
  }
  for (const rule of collection.mock?.rules || []) {
    const place = `Mock ${rule.method || ""} ${rule.path || ""}`.trim();
    for (const [rows, kind, label] of [[rule.headers, "headers", "Header"], [rule.when?.headers, "headers", tr("조건 Header")], [rule.when?.query, "query", tr("조건 Param")]])
      visitRows(rows, kind, (key, clear, value) => found(place, label + " " + key, clear, value));
  }
}

export function directSecrets(collection) {
  const lines = [];
  visitSecrets(collection, (place, what) => lines.push(place + " · " + what));
  return lines;
}

// The same places, for hiding these values from an agent.
export function directSecretValues(collection) {
  const values = [];
  visitSecrets(collection, (_place, _what, _clear, value) => values.push(String(value)));
  return values;
}

export function shareCollection(collection, { includeSecrets = false } = {}) {
  const { syncUndo, sourceFile, ...rest } = collection;
  const shared = structuredClone({ ...rest, environments: shareableEnvironments(rest.environments) });
  if (!includeSecrets) visitSecrets(shared, (_place, _what, clear) => clear());
  return shared;
}
