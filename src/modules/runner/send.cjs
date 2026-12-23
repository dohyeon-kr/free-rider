"use strict";

const { randomUUID } = require("node:crypto");
const { execute } = require("./index.cjs");
const { effectiveRequest, rows } = require("./context.cjs");
const { applyAuth, interpolate, pathNames, resolveRequestTarget } = require("./request.cjs");
const { mergeVariableScopes } = require("../env/index.cjs");
const { activeValues, explainOff } = require("../env/active.mjs");
const { createMasker, sensitiveField, workspaceSecrets } = require("../mcp/redact.cjs");
const { valuesFor } = require("../concurrent/options.mjs");

const BODY_LIMIT = 512 * 1024, LOG_LIMIT = 4000, LOG_LINES = 100;

// The values that are secret in what was just sent and received, as
// [value, label]. They are kept with the record: later the key may be replaced
// or deleted, and nothing else would tell what to hide from an AI tool.
function secretsOf({ collection, environment, request, runtime, variables = {}, cookies = [] }) {
  const id = collection?.id || "default";
  const used = { ...collection, environments: [...(collection?.environments || []), ...(environment ? [environment] : [])],
    requests: [...(collection?.requests || []), ...(request ? [request] : [])] };
  const captured = [...runtime.captured().filter((item) => item.scope.startsWith(id + ":")),
    ...Object.entries(variables).map(([name, value]) => ({ name, value }))];
  const found = new Map();
  for (const { value, label } of workspaceSecrets({ collections: [used] }, { captured, cookies }))
    if (!found.has(value)) found.set(value, label);
  return [...found];
}
const maskOf = (hidden) => createMasker(hidden.map(([value, label]) => ({ value, label })));
function withHidden(entry, context) {
  return { ...entry, hidden: secretsOf(context) };
}

// Cuts never leave half a secret at the end, which nothing could find any more.
function recordParts(result, hidden) {
  const mask = maskOf(hidden), text = String(result.body || "");
  return {
    request: typeof result.request?.body === "string"
      ? { ...result.request, body: mask.cut(result.request.body, BODY_LIMIT) }
      : { ...result.request, body: result.request?.body ?? "" },
    response: {
      status: result.status || 0,
      statusText: result.statusText || "",
      headers: result.headers || {},
      body: mask.cut(text, BODY_LIMIT),
      bodyTruncated: text.length > BODY_LIMIT,
      bodyHash: result.bodyHash,
      bytes: result.bytes || 0,
      elapsed: result.elapsed || 0,
      error: result.error || "",
    },
    logs: (result.logs || []).slice(0, LOG_LINES).map((line) => mask.cut(String(line), LOG_LIMIT)),
    scriptError: result.scriptError || "",
  };
}

// What extracted values were called in the response, when that name says secret.
// Below such a name ({"tokens": ["abc"]}) a number is only a count.
function secretFields(request, values) {
  const found = {};
  for (const [name, path] of Object.entries(request?.extract || {})) {
    if (!Object.hasOwn(values, name)) continue;
    const names = pathNames(path), last = names.at(-1);
    const field = sensitiveField(last, values[name]) ? last : /^-?[\d.]+$/.test(values[name]) ? "" : names.find((item) => sensitiveField(item, ""));
    if (field) found[name] = field;
  }
  return found;
}

// Sends one request with everything around it: variables, cookies, the check on
// where it goes and the record for Track. The person and AI tools both use it.
//
// door(): { person, touch } or null. `agent.beforeSend` is the same check for an
// AI tool.
function createSender({ runtime, resolveFile, cookies, fetcher, door = () => null, publish }) {
  const scopeOf = (request, environment, collection) => {
    const context = effectiveRequest(collection || {}, request || {});
    return { context, scope: {
      ...(environment || {}),
      values: { ...valuesFor(0), ...mergeVariableScopes(context.vars, activeValues(environment), context.scopedVars) },
      id: (collection?.id || "default") + ":" + (environment?.id || "default"),
    } };
  };

  async function send({ request, environment, collection, interceptors, signal, agent = null }) {
    const startedAt = Date.now();
    let requestCookies = [];
    let prepared = { url: request?.url || "", method: request?.method || "GET", headers: {}, body: request?.body || "" };
    const entry = (id, cookieList, parts) => ({
      id,
      at: startedAt,
      ...(agent ? { via: "mcp" } : {}),
      collectionId: collection?.id || "",
      collectionTitle: collection?.title || "",
      requestId: request?.id || "",
      environmentName: environment?.name || "",
      name: request?.name || prepared.url || "Request",
      replayable: true,
      ...parts,
      cookies: cookieList,
    });
    const replay = () => structuredClone({ request, environment, collection, interceptors });
    try {
      const { context, scope } = scopeOf(request, environment, collection);
      const beforeSend = agent?.beforeSend ||
        ((sent) => door()?.person({ ...sent, collection, request, environment }));
      const result = await execute(
        context.request,
        runtime.resolve(scope, { agent: !!agent }),
        signal,
        interceptors,
        activeValues(environment),
        resolveFile,
        async (url, options) => {
          requestCookies = await cookies(url);
          return fetcher(url, options);
        },
        beforeSend,
      );
      prepared = result.request || prepared;
      if (agent && Object.keys(result.variables).length) door()?.touch(collection);
      runtime.remove(scope.id, result.deleted || [], { agent: !!agent });
      runtime.capture(scope.id, result.variables, new URL(prepared.url).origin, { agent: !!agent, fields: secretFields(request, result.variables) });
      const id = randomUUID();
      const current = await cookies(prepared.url);
      const jar = { request: requestCookies, current, setCookie: result.setCookies || [] };
      const hidden = secretsOf({ collection, environment, request, runtime, variables: result.variables, cookies: [...requestCookies, ...current] });
      publish({
        ...entry(id, jar, recordParts(result, hidden)),
        hidden,
        timing: result.timing || { waiting: 0, download: 0, total: result.elapsed || 0 },
      }, replay());
      return { ...result, entryId: id, variables: Object.keys(result.variables) };
    } catch (error) {
      explainOff(error, environment);
      // Nothing was sent when the person said no.
      if (error.approval) throw error;
      const hidden = secretsOf({ collection, environment, request, runtime, cookies: requestCookies });
      const total = Date.now() - startedAt;
      publish({
        ...entry(randomUUID(), { request: requestCookies, current: [], setCookie: [] },
          recordParts({ request: prepared, elapsed: total, error: error.message }, hidden)),
        hidden,
        timing: { waiting: 0, download: 0, total },
      }, replay());
      throw error;
    }
  }

  // The address and headers of an SSE or WebSocket request.
  function prepareRealtime(request, environment, collection, { agent = false } = {}) {
    try {
      const { context, scope } = scopeOf(request, environment, collection);
      const target = resolveRequestTarget(context.request, runtime.resolve(scope, { agent }));
      const url = new URL(target.url);
      for (const parameter of target.parameters)
        if (parameter.location !== "path") url.searchParams.append(parameter.key, parameter.value);
      const headers = Object.fromEntries(rows(context.request.headers).map(([key, value]) => [key, interpolate(value, target.variables)]));
      applyAuth(headers, context.request.authConfig, target.variables);
      return { url: url.toString(), headers };
    } catch (error) {
      throw explainOff(error, environment);
    }
  }

  // For many sends of one request (modules/concurrent): what send() fills in, worked out
  // once, so that the sends share one login and none of them changes it for another.
  async function resolved(request, environment, collection, { agent = false } = {}) {
    const { context, scope } = scopeOf(request, environment, collection);
    return { request: context.request, variables: runtime.resolve(scope, { agent }), environment: activeValues(environment) };
  }
  return { send, prepareRealtime, resolved };
}

module.exports = { createSender, secretsOf, withHidden };
