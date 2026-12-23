"use strict";

const { randomUUID } = require("node:crypto");
const { execute } = require("./index.cjs");
const { effectiveRequest, rows } = require("./context.cjs");
const { applyAuth, interpolate, pathNames, resolveRequestTarget } = require("./request.cjs");
const { mergeVariableScopes } = require("../env/index.cjs");
const { activeValues, explainOff } = require("../env/active.mjs");
const { tr } = require("../../i18n.mjs");
const { createMasker, sensitiveField, tokenMask, workspaceSecrets } = require("../mcp/redact.cjs");
const { valuesFor } = require("../concurrent/options.mjs");

const BODY_LIMIT = 512 * 1024, LOG_LIMIT = 4000, LOG_LINES = 100;

// The values that are secret in what was just sent and received, as
// [value, label]. They are kept with the record: later the key may be replaced
// or deleted, and nothing else would tell what to hide from an AI tool.
function secretsOf({ collection, environment, request, runtime, variables = {}, cookies = [], tokens = [] }) {
  const id = collection?.id || "default";
  const used = { ...collection, environments: [...(collection?.environments || []), ...(environment ? [environment] : [])],
    requests: [...(collection?.requests || []), ...(request ? [request] : [])] };
  const captured = [...runtime.captured().filter((item) => item.scope.startsWith(id + ":")),
    ...Object.entries(variables).map(([name, value]) => ({ name, value }))];
  const found = new Map();
  for (const { value, label } of workspaceSecrets({ collections: [used] }, { captured, cookies, tokens }))
    if (!found.has(value)) found.set(value, label);
  return [...found];
}
const maskOf = (hidden) => createMasker(hidden.map(([value, label]) => ({ value, label })));
function withHidden(entry, context) {
  return { ...withoutTokens(entry, context.tokens), hidden: withoutTokenValues(secretsOf(context), context.tokens) };
}
// The list is in the file with the record, and a deleted token must be in no file.
const withoutTokenValues = (hidden, tokens = []) => hidden.filter(([value]) => !tokens.includes(value));
// OAuth tokens are not written into a record at all, also not for the person: a
// record is kept long after, and nobody typed them.
function withoutTokens(parts, tokens = []) {
  if (!tokens.length) return parts;
  const mask = tokenMask(tokens);
  return Object.fromEntries(Object.entries(parts).map(([name, value]) =>
    [name, ["name", "request", "response", "logs", "scriptError", "cookies"].includes(name) ? mask(value) : value]));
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
// AI tool, and `agent.login` asks whether it may open a login in the browser.
// oauth: createOAuth(), or null where there is none.
function createSender({ runtime, resolveFile, cookies, fetcher, door = () => null, publish, oauth = null }) {
  const scopeOf = (request, environment, collection) => {
    const context = effectiveRequest(collection || {}, request || {});
    return { context, scope: {
      ...(environment || {}),
      values: { ...valuesFor(0), ...mergeVariableScopes(context.vars, activeValues(environment), context.scopedVars) },
      id: (collection?.id || "default") + ":" + (environment?.id || "default"),
    } };
  };
  const tokensOf = (collection) => oauth?.secrets(collection?.id || "default") || [];

  // The OAuth settings that count for a request, or null. {{names}} in them mean
  // what they mean where the settings are, so all requests below share one token.
  function oauthTarget({ request, environment, collection }, { agent = false } = {}) {
    const { context, scope } = scopeOf(request, environment, collection);
    const auth = context.request.authConfig, { id: owner, vars, scopedVars } = context.authOwner;
    if (auth.type !== "oauth2" || !oauth) return null;
    return { auth, owner, collectionId: collection?.id || "default", environmentId: environment?.id || "default",
      values: runtime.resolve({ ...scope, values: mergeVariableScopes(vars, activeValues(environment), scopedVars) }, { agent }) };
  }
  // The token request goes through the same door as every other request.
  const personCheck = ({ environment, collection }) => (sent) =>
    door()?.person({ ...sent, collection, environment, name: tr("OAuth 2.0 토큰") });

  // Puts a token into the request that is about to be sent. Returns what to say about it.
  async function giveToken(context, { request, environment, collection, signal, agent }, target = oauthTarget({ request, environment, collection }, { agent: !!agent })) {
    if (!target) return [];
    try {
      const { token, renewed } = await oauth.authorize(target, { signal, check: agent?.beforeSend || personCheck({ environment, collection }) });
      context.request.authConfig = { type: "oauth2", accessToken: token.accessToken };
      return renewed ? [tr("OAuth 2.0 토큰을 새로 받았어요.")] : [];
    } catch (error) {
      return refused(error, target, { environment, collection, agent });
    }
  }
  async function refused(error, target, { environment, collection, agent }) {
    if (error.loginNeeded && agent?.login) await agentLogin(target, error, { environment, collection, agent });
    throw error;
  }
  // An AI tool never opens a login by itself. When the person allows it, the login
  // goes on without the tool: people need longer than a tool waits.
  async function agentLogin(target, error, { environment, collection, agent }) {
    if (oauth.signingIn()) throw Error("A login is already open in the user's browser. Wait until they have finished, then try again.");
    const { authUrl, tokenUrl } = error.addresses;
    for (const url of [authUrl, tokenUrl]) await agent.beforeSend({ url, method: url === authUrl ? "GET" : "POST", headers: {}, body: "" });
    await agent.login({ address: new URL(authUrl).origin });
    oauth.obtain(target, { check: personCheck({ environment, collection }) }).catch(() => {}); // The Auth tab says why.
    throw Error("The user allowed the login and it is now open in their browser. Nothing was sent. Ask them to finish it, then try again.");
  }

  async function send({ request, environment, collection, interceptors, signal, agent = null }) {
    const startedAt = Date.now();
    let requestCookies = [], sentToken = "";
    // Another request may have renewed the token while this one was on its way.
    const tokensNow = () => [...new Set([sentToken, ...tokensOf(collection)])].filter(Boolean);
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
      const notes = await giveToken(context, { request, environment, collection, signal, agent });
      sentToken = context.request.authConfig.type === "oauth2" ? context.request.authConfig.accessToken : "";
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
      if (sentToken && result.status === 401) notes.push(tr("서버가 토큰을 받지 않았어요. Auth 탭에서 토큰을 새로 받아요."));
      result.logs = [...notes, ...(result.logs || [])];
      if (agent && Object.keys(result.variables).length) door()?.touch(collection);
      runtime.remove(scope.id, result.deleted || [], { agent: !!agent });
      runtime.capture(scope.id, result.variables, new URL(prepared.url).origin, { agent: !!agent, fields: secretFields(request, result.variables) });
      const id = randomUUID();
      const current = await cookies(prepared.url);
      const jar = { request: requestCookies, current, setCookie: result.setCookies || [] };
      const tokens = tokensNow();
      const hidden = secretsOf({ collection, environment, request, runtime, variables: result.variables, cookies: [...requestCookies, ...current], tokens });
      publish({
        ...withoutTokens(entry(id, jar, recordParts(result, hidden)), tokens),
        hidden: withoutTokenValues(hidden, tokens),
        timing: result.timing || { waiting: 0, download: 0, total: result.elapsed || 0 },
      }, replay());
      const { request: sent, logs, scriptError } = withoutTokens({ request: result.request, logs: result.logs, scriptError: result.scriptError }, tokens);
      return { ...result, request: sent, logs, scriptError, entryId: id, variables: Object.keys(result.variables) };
    } catch (error) {
      explainOff(error, environment);
      // Nothing was sent when the person said no.
      if (error.approval) throw error;
      const tokens = tokensNow(), hidden = secretsOf({ collection, environment, request, runtime, cookies: requestCookies, tokens });
      const total = Date.now() - startedAt;
      publish({
        ...withoutTokens(entry(randomUUID(), { request: requestCookies, current: [], setCookie: [] },
          recordParts({ request: prepared, elapsed: total, error: error.message }, hidden)), tokens),
        hidden: withoutTokenValues(hidden, tokens),
        timing: { waiting: 0, download: 0, total },
      }, replay());
      throw error;
    }
  }

  // The address and headers of an SSE or WebSocket request.
  async function prepareRealtime(request, environment, collection, { agent = null } = {}) {
    try {
      const { context, scope } = scopeOf(request, environment, collection);
      // A WebSocket cannot carry headers here, so it needs no token either.
      if (request?.type === "websocket" && context.request.authConfig.type === "oauth2") context.request.authConfig = { type: "none" };
      const target = resolveRequestTarget(context.request, runtime.resolve(scope, { agent: !!agent }));
      const url = new URL(target.url);
      for (const parameter of target.parameters)
        if (parameter.location !== "path") url.searchParams.append(parameter.key, parameter.value);
      await giveToken(context, { request, environment, collection, agent });
      const headers = Object.fromEntries(rows(context.request.headers).map(([key, value]) => [key, interpolate(value, target.variables)]));
      applyAuth(headers, context.request.authConfig, target.variables);
      return { url: url.toString(), headers };
    } catch (error) {
      throw explainOff(error, environment);
    }
  }

  // For the Auth tab: what it shows, and what its buttons do.
  function oauthActions(place) {
    const target = oauthTarget(place), check = personCheck(place);
    if (!target) throw Error(tr("OAuth 2.0 설정을 찾지 못했어요."));
    const run = (work) => async () => {
      try { await work(); } catch (error) { throw explainOff(error, place.environment); }
    };
    return {
      status: () => oauth.status(target),
      obtain: run(() => oauth.obtain(target, { check })),
      refresh: run(() => oauth.refresh(target, { check })),
      clear: () => oauth.clear(target),
    };
  }

  // For many sends of one request (modules/concurrent): what send() fills in, worked out
  // once, so that the sends share one login and none of them changes it for another.
  // Nothing is sent yet, so an OAuth token that has to come first is only named: tokenFrom
  // is where it comes from. authorize() gets it, one for all of them.
  async function resolved(request, environment, collection, { agent = null } = {}) {
    const { context, scope } = scopeOf(request, environment, collection);
    const place = { request, environment, collection, agent }, target = oauthTarget(place, { agent: !!agent });
    let tokenFrom = "", authorize = null;
    if (target) {
      const { token, good, settings } = await oauth.look(target).catch((error) => refused(error, target, place));
      context.request.authConfig = { type: "oauth2", accessToken: good ? token.accessToken : "comes-before-sending" };
      if (!good) tokenFrom = new URL(settings.tokenUrl).origin;
      // Returns the values nobody may see afterwards.
      authorize = async (signal) => {
        await giveToken(context, { ...place, signal }, target); // From where the question said.
        return [...new Set([context.request.authConfig.accessToken, ...tokensOf(collection)])];
      };
    }
    return { request: context.request, variables: runtime.resolve(scope, { agent: !!agent }), environment: activeValues(environment), tokenFrom, authorize };
  }
  return { send, prepareRealtime, resolved, oauthActions, oauthTarget };
}

module.exports = { createSender, secretsOf, withHidden };
