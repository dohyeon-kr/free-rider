// What may leave this computer in an exported file or a Git repository.
// Environment values never do. Credentials typed directly into a request are
// left out as well, unless the user explicitly asks to include them.
const SECRET_NAME = /(?:^|[_-])(?:password|passwd|pwd|token|secret|api[_-]?key|authorization|credentials?|private[_-]?key)$/i;
const SECRET_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

function secretName(name, header) {
  const text = String(name || "").trim();
  if (header && SECRET_HEADERS.has(text.toLowerCase())) return true;
  return SECRET_NAME.test(text.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));
}
const literal = (value) => String(value ?? "").trim() !== "" && !/\{\{[^{}]+\}\}/.test(String(value));

export function shareableEnvironments(environments = []) {
  return environments.map((e) => ({
    id: e.id,
    name: e.name,
    values: Object.fromEntries(Object.keys(e.values).sort().map((k) => [k, ""])),
  }));
}

function visitRows(value, header, found) {
  if (Array.isArray(value)) {
    for (const row of value)
      if (secretName(row?.key, header) && literal(row.value)) found(row.key, () => { row.value = ""; });
  } else {
    for (const [key, item] of Object.entries(value || {}))
      if (secretName(key, header) && literal(item)) found(key, () => { value[key] = ""; });
  }
}

function visitSecrets(collection, found) {
  const places = [
    ["컬렉션", collection],
    ...(collection.folders || []).map((folder) => ["폴더 " + folder.path, folder]),
    ...(collection.requests || []).map((request) => ["요청 " + (request.name || request.url), request]),
  ];
  for (const [place, target] of places) {
    const auth = target.authConfig;
    // Values left behind after switching the Auth type are still written to the file.
    for (const [key, label] of [["token", "Bearer Token"], ["password", "Basic Auth 비밀번호"]])
      if (auth && literal(auth[key])) found(place, "Auth의 " + label, () => { auth[key] = ""; });
    for (const [prop, label] of [["headers", "Header"], ["query", "Param"], ["vars", "변수"]])
      visitRows(target[prop], prop === "headers", (key, clear) => found(place, label + " " + key, clear));
  }
}

export function directSecrets(collection) {
  const lines = [];
  visitSecrets(collection, (place, what) => lines.push(place + " · " + what));
  return lines;
}

export function shareCollection(collection, { includeSecrets = false } = {}) {
  const { syncUndo, sourceFile, ...rest } = collection;
  const shared = structuredClone({ ...rest, environments: shareableEnvironments(rest.environments) });
  if (!includeSecrets) visitSecrets(shared, (_place, _what, clear) => clear());
  return shared;
}
