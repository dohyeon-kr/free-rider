"use strict";

const { effectiveRequest } = require("../runner/context.cjs");
const { OAUTH_FIELDS } = require("../auth/config.mjs");
const { INDEX } = require("../concurrent/options.mjs");
const { isOff, VARIABLE } = require("../env/active.mjs");

const rows = (value) => Array.isArray(value) ? value.filter((row) => row?.enabled !== false && row?.key)
  : Object.entries(value || {}).map(([key, item]) => ({ key, value: item }));

// Which {{variables}} a request needs and where each value would come from.
// "missing", "empty" and "switched off" are the usual reasons it cannot be sent.
function usedVariables(col, request, environment, captured = []) {
  const { request: ready } = effectiveRequest(col, request);
  const auth = ready.authConfig || {};
  const used = [ready.url, ...rows(ready.query).map((row) => row.value), ...Object.values(ready.headers || {}),
    ready.bodyType === "none" ? "" : ready.body, ...(ready.bodyType === "form-urlencoded" ? rows(ready.form).map((row) => row.value) : []),
    ...(auth.type === "bearer" ? [auth.token] : auth.type === "basic" ? [auth.username, auth.password]
      : auth.type === "oauth2" ? [auth.password, ...OAUTH_FIELDS.map((name) => auth[name])] : [])];
  const names = new Set(used.flatMap((text) => [...String(text ?? "").matchAll(VARIABLE)].map((match) => match[1].trim())));
  const has = (scope, name) => rows(scope?.vars).some((row) => row.key === name);
  const folders = (col.folders || []).filter((folder) => request.group === folder.path || request.group?.startsWith(folder.path + "/"));
  const parameters = new Map(rows(request.query).map((row) => [row.key, row.value]));
  return [...names].map((name) => {
    const values = environment?.values || {};
    let source = "missing";
    if (name === INDEX) return { name, source: "number of the request" };
    if (parameters.has(name)) source = String(parameters.get(name) ?? "") === "" ? "empty path parameter" : "path parameter";
    else if (captured.includes(name)) source = "captured from a response";
    else if (has(request, name)) source = "request";
    else if (Object.hasOwn(values, name) && !isOff(environment, name) && String(values[name] ?? "") !== "") source = "environment";
    else if (folders.some((folder) => has(folder, name))) source = "folder";
    else if (has(col, name)) source = "collection";
    else if (isOff(environment, name)) source = "switched off in the environment";
    else if (Object.hasOwn(values, name)) source = "empty in the environment";
    return { name, source };
  });
}

module.exports = { usedVariables };
