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
// Values taken from responses and scripts. What came out of a request that an AI
// tool sent is kept apart: the person's own requests use it only for a name that
// has no value anywhere, so it can never change where they go or what they send.
class EnvironmentStore {
  #tokens = new Map();
  #agent = new Map();
  #origins = new Map();
  #fields = new Map();
  resolve(environment, { agent = false } = {}) {
    const values = { ...environment.values };
    // A captured token of the same name must not bring a switched-off variable back.
    const take = (tokens, wanted = () => true) => {
      for (const [key, value] of Object.entries(tokens || {})) {
        if (isOff(environment, key) || !wanted(key)) continue;
        if (value === undefined) delete values[key];
        else values[key] = value;
      }
    };
    const missing = (key) => String(environment.values?.[key] ?? "") === "";
    if (!agent) take(this.#agent.get(environment.id), missing);
    take(this.#tokens.get(environment.id));
    if (agent) take(this.#agent.get(environment.id));
    return values;
  }
  // `origin` is the server the values came from, `fields` what they were called there.
  capture(id, values, origin = "", { agent = false, fields = {} } = {}) {
    const layer = agent ? this.#agent : this.#tokens;
    layer.set(id, { ...layer.get(id), ...values });
    if (!agent) for (const name of Object.keys(values)) delete this.#agent.get(id)?.[name]; // The newest one counts.
    const layerId = JSON.stringify([agent, id]);
    this.#fields.set(layerId, { ...this.#fields.get(layerId), ...Object.fromEntries(Object.keys(values).map((name) => [name, fields[name] || ""])) });
    this.#origins.set(id, { ...this.#origins.get(id), ...Object.fromEntries(Object.keys(values).map((name) => [name, origin])) });
  }
  captured() {
    return [this.#tokens, this.#agent].flatMap((layer, index) => [...layer].flatMap(([scope, values]) => Object.entries(values)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => ({ scope, name, value, origin: this.#origins.get(scope)?.[name] || "",
        agent: index === 1, field: this.#fields.get(JSON.stringify([index === 1, scope]))?.[name] || "" }))));
  }
  remove(id, keys, { agent = false } = {}) {
    if (!keys.length) return;
    // Gone for the agent only; the person's own value stays.
    if (agent) this.#agent.set(id, { ...this.#agent.get(id), ...Object.fromEntries(keys.map((key) => [key, undefined])) });
    else for (const layer of [this.#tokens, this.#agent]) for (const key of keys) delete layer.get(id)?.[key];
  }
  clear() {
    this.#tokens.clear();
    this.#agent.clear();
    this.#origins.clear();
    this.#fields.clear();
  }
}
module.exports = { parseEnv, shareableEnvironments, mergeVariableScopes, EnvironmentStore };
