const { shareableEnvironments } = require("../workspace/share.mjs");
const { isOff } = require("./active.mjs");
function parseEnv(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
    );
    if (!m) continue;
    let v = m[2];
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    Object.defineProperty(result, m[1], {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}
function mergeVariableScopes(baseVars = {}, environmentValues = {}, scopedVars = {}) {
  const values = { ...baseVars };
  for (const [key, value] of Object.entries(environmentValues || {})) {
    const empty = value === "" || value == null;
    if (!empty || !Object.hasOwn(values, key)) values[key] = value ?? "";
  }
  return { ...values, ...scopedVars };
}
class EnvironmentStore {
  #tokens = new Map();
  #origins = new Map();
  resolve(environment) {
    // A captured token of the same name must not bring a switched-off variable back.
    const tokens = Object.entries(this.#tokens.get(environment.id) || {})
      .filter(([key]) => !isOff(environment, key));
    return { ...environment.values, ...Object.fromEntries(tokens) };
  }
  // `origin` is the server the values came from.
  capture(id, values, origin = "") {
    this.#tokens.set(id, { ...this.#tokens.get(id), ...values });
    this.#origins.set(id, { ...this.#origins.get(id), ...Object.fromEntries(Object.keys(values).map((name) => [name, origin])) });
  }
  captured() {
    return [...this.#tokens].flatMap(([scope, values]) => Object.entries(values)
      .map(([name, value]) => ({ scope, name, value, origin: this.#origins.get(scope)?.[name] || "" })));
  }
  remove(id,keys) {const values=this.#tokens.get(id);if(values)for(const key of keys)delete values[key];}
  clear() {
    this.#tokens.clear();
    this.#origins.clear();
  }
}
module.exports = { parseEnv, shareableEnvironments, mergeVariableScopes, EnvironmentStore };
