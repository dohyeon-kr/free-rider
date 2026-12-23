"use strict";

const { activeValues } = require("../env/active.mjs");
const { mergeVariableScopes } = require("../env/index.cjs");
const { effectiveRequest, rows } = require("../runner/context.cjs");
const { mockUpstreamSetting } = require("../../ui/mock-upstream.mjs");

const MAX_HOST = 260;
const NAME = /\{\{([^{}]*)\}\}/g;

function isLoopback(host) {
  if (host === "localhost" || host === "[::1]" || host === "[::]" || host === "0.0.0.0") return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(host)) return true;
  // ::ffff:127.0.0.1, which the URL parser writes as [::ffff:7f00:1].
  return /^\[::(?:ffff:)?(?:7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0)\]$/.test(host);
}
// The server a URL belongs to. One server has one spelling here: ws is http,
// and every name of this computer is 127.0.0.1. "" for what is not a server.
function originOf(value) {
  let url;
  try { url = new URL(String(value)); } catch { return ""; }
  const protocol = { "http:": "http:", "https:": "https:", "ws:": "http:", "wss:": "https:" }[url.protocol];
  if (!protocol || !url.hostname) return "";
  const host = url.hostname.replace(/\.+$/, "").toLowerCase();
  if (!host || host.length > MAX_HOST) return "";
  return `${protocol}//${isLoopback(host) ? "127.0.0.1" : host}${url.port ? ":" + url.port : ""}`;
}

// Fills {{names}} the way a request does (request.cjs), but a missing one leaves
// a mark instead of an error.
const HOLE = "\u0000";
function fill(text, variables, parameters, inside = new Set()) {
  return String(text ?? "").replace(NAME, (_, raw) => {
    const name = raw.trim();
    if (parameters?.has(name) && !inside.has(name)) return fill(parameters.get(name), variables, parameters, new Set([...inside, name]));
    return Object.hasOwn(variables, name) ? String(variables[name]) : HOLE;
  });
}
function filledOrigin(text, variables, parameters) {
  const url = fill(text, variables, parameters);
  const head = /^[^:/?#]*:\/*[^/?#\\]*/.exec(url)?.[0] || url;
  return head.includes(HOLE) ? "" : originOf(url.replaceAll(HOLE, "x"));
}

// Up to the end of the server name. {{names}} may hold a slash themselves.
const HEAD = /^(?:\{\{[^{}]*\}\}|[^/?#])*(?:\/\/(?:\{\{[^{}]*\}\}|[^/?#])*)?/;

// Everything a collection sends by itself, without anything captured: for every
// request in every environment, where it goes and what its variables are.
function destinations(collection, state = {}) {
  const found = new Map(), seen = new Map();
  for (const environment of collection.environments || []) {
    const active = activeValues(environment);
    for (const request of collection.requests || []) {
      const { vars, scopedVars } = effectiveRequest(collection, request);
      // Most requests share a folder and have no variables of their own.
      const scope = JSON.stringify([environment.id, request.group || "", scopedVars]);
      if (!seen.has(scope)) seen.set(scope, { values: mergeVariableScopes(vars, active, scopedVars), origins: new Map() });
      const { values, origins } = seen.get(scope);
      const head = HEAD.exec(String(request.url || ""))[0];
      // A parameter row fills {{names}} as well, before any variable.
      const parameters = new Map(rows(request.query).filter(([, value]) => value !== ""));
      let origin = origins.get(head);
      if (parameters.size && head.includes("{{")) origin = filledOrigin(head + "/", values, parameters);
      else if (origin === undefined) origins.set(head, origin = filledOrigin(head + "/", values));
      found.set(JSON.stringify([environment.id, request.id]), {
        origin, values, parameters, name: request.name || request.url || "",
        environment: environment.name || "", requestId: request.id, environmentId: environment.id,
      });
    }
    const values = { ...active };
    if (values.baseUrl === undefined && values.baseURL !== undefined) values.baseUrl = values.baseURL;
    if (values.baseURL === undefined && values.baseUrl !== undefined) values.baseURL = values.baseUrl;
    found.set(JSON.stringify([environment.id, "", "mock"]), {
      origin: filledOrigin(mockUpstreamSetting(state, collection), values), values: {}, parameters: new Map(),
      name: "Mock", environment: environment.name || "", requestId: "", environmentId: environment.id,
    });
  }
  return found;
}
const ownOrigins = (collection, state) => [...new Set([...destinations(collection, state).values()].map((item) => item.origin).filter(Boolean))];

module.exports = { destinations, isLoopback, originOf, ownOrigins };
