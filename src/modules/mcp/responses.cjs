"use strict";

const { CheckTime, CheckTooLong, Hidden, validate } = require("../mock/schema.cjs");
const { binaryType } = require("../../ui/response-text.mjs");
const { redactCookies, redactHeaders, redactText, redactUrl } = require("./redact.cjs");

const DEFAULT_BODY = 20000;
const MAX_BODY = 500000;
const MAX_PROBLEMS = 20;
const MAX_READ = 1024 * 1024; // Hiding runs in the app's main process, so a huge body is cut before it.

const header = (headers, wanted) =>
  String(Object.entries(headers || {}).find(([name]) => name.toLowerCase() === wanted)?.[1] || "");
const isJson = (type) => /(?:^|[/+])json$/i.test(type.split(";")[0].trim());

// `raw` as it was, except that what is hidden in `safe` is only a type.
function withHidden(raw, safe) {
  if (raw && safe && typeof raw === "object" && typeof safe === "object") {
    if (Array.isArray(raw)) return raw.map((item, index) => withHidden(item, safe[index]));
    const names = Object.keys(safe);
    return Object.fromEntries(Object.entries(raw).map(([, item], index) => [names[index], withHidden(item, safe[names[index]])]));
  }
  return raw === safe ? raw : new Hidden(raw);
}
// Compares a response with what the saved request's OpenAPI operation promises.
// safeBody: the same body as an agent may see it. The result never says more
// about a hidden value than its type. `time`: shared by several checks in a row.
function checkResponse(request, response, safeBody, time = new CheckTime()) {
  const documented = Object.keys(request?.responses || {});
  if (!documented.length)
    return { result: "no_spec", detail: "This request has no OpenAPI responses. Link a spec or use review_openapi with a document." };
  if (!response?.status) return { result: "no_response", detail: "The request got no HTTP response." };
  const status = String(response.status);
  const key = documented.find((item) => item === status) ||
    documented.find((item) => item.toUpperCase() === status[0] + "XX") ||
    documented.find((item) => item === "default");
  if (!key)
    return { result: "mismatch", status: response.status, documentedStatuses: documented,
      problems: [`HTTP ${status} is not documented`] };
  const content = request.responses[key]?.content || {};
  const types = Object.keys(content);
  const type = header(response.headers, "content-type");
  if (!types.length)
    return { result: "match", status: response.status, detail: "The spec describes no body for this status, so only the status was checked." };
  const media = types.find((item) => item.toLowerCase() === type.split(";")[0].trim().toLowerCase()) ||
    (isJson(type) ? types.find(isJson) : undefined) || types.find((item) => item === "*/*");
  if (!media)
    return { result: "mismatch", status: response.status,
      problems: [`Content-Type is ${type || "missing"}, but the spec documents ${types.join(", ")}`] };
  const schema = content[media]?.schema;
  if (!schema || !Object.keys(schema).length || !isJson(type || media))
    return { result: "match", status: response.status, detail: "The spec has no JSON schema for this body, so only the status and type were checked." };
  if (response.bodyTruncated)
    return { result: "unknown", status: response.status, detail: "The recorded body was too large to keep whole. Send the request again to check it." };
  let body;
  try {
    body = JSON.parse(response.body);
  } catch {
    return { result: "mismatch", status: response.status, problems: ["$: the body is not valid JSON"] };
  }
  try {
    body = withHidden(body, JSON.parse(safeBody));
  } catch {
    return { result: "unknown", status: response.status, detail: "Too much of this body is hidden to check it." };
  }
  let problems;
  time.resume();
  try {
    problems = validate(schema, body, "$", 0, time);
  } catch (error) {
    if (!(error instanceof CheckTooLong)) throw error;
    return { result: "unknown", status: response.status,
      detail: "The check took too long and was stopped, so it is not known whether the body fits the spec. A pattern in the spec may be too slow to run. Check one request at a time with requestId." };
  } finally { time.pause(); }
  return problems.length
    ? { result: "mismatch", status: response.status, problems: problems.slice(0, MAX_PROBLEMS),
      ...(problems.length > MAX_PROBLEMS ? { moreProblems: problems.length - MAX_PROBLEMS } : {}) }
    : { result: "match", status: response.status };
}

function bodyLimit(args, fallback = DEFAULT_BODY) {
  if (args?.maxBodyChars === undefined) return fallback;
  if (!Number.isInteger(args.maxBodyChars) || args.maxBodyChars < 0 || args.maxBodyChars > MAX_BODY)
    throw Error(`maxBodyChars must be an integer from 0 to ${MAX_BODY}.`);
  return args.maxBodyChars;
}
// Hide first and cut afterwards: a secret cut in half would no longer be found.
const readBody = (body, mask) => redactText(mask(mask.cut(String(body ?? ""), MAX_READ)));
function cutBody(text, limit, offset = 0) {
  const shown = text.slice(offset, offset + limit);
  return {
    body: shown,
    ...(shown.length < text.length
      ? { bodyCut: `Characters ${offset}-${offset + shown.length} of ${text.length}. Read more with get_last_response and bodyOffset, or raise maxBodyChars.` }
      : {}),
  };
}
// `safeBody` is the body with secrets hidden.
function readable(response, safeBody, limit, offset) {
  const binary = binaryType(response?.headers, response?.body);
  if (binary) return { body: "", bodyCut: `Not text: ${binary}, ${response.bytes || 0} bytes.` };
  return cutBody(safeBody, limit, offset);
}

// The result of a request that was just sent.
function sentView(result, request, mask, limit) {
  if (!result || typeof result !== "object") return result;
  const { headers, setCookies, body, bodyTruncated, request: sent, logs, scriptError, bodyHash: _hash, ...rest } = result;
  const safeBody = body === undefined ? "" : readBody(body, mask);
  const large = String(body ?? "").length > MAX_READ;
  return {
    ...rest,
    ...(scriptError ? { scriptError: redactText(mask(String(scriptError))) } : {}),
    ...(sent ? { request: { ...sent, url: redactUrl(mask(sent.url)), headers: redactHeaders(mask(sent.headers)),
      body: sent.body === undefined ? undefined : cutBody(readBody(typeof sent.body === "string" ? sent.body : JSON.stringify(sent.body), mask), limit).body } } : {}),
    ...(headers ? { headers: redactHeaders(mask(headers)) } : {}),
    ...(setCookies?.length ? { setCookies: redactCookies(setCookies) } : {}),
    ...(logs ? { logs: logs.slice(0, 100).map((line) => redactText(mask(mask.cut(String(line), 4000)))) } : {}),
    ...(body === undefined ? {} : readable(result, safeBody, limit)),
    ...(request && result.status ? { specCheck: checkResponse(request, large ? { ...result, bodyTruncated: true } : result, safeBody) } : {}),
  };
}

// What came in from an SSE or WebSocket request. One secret may be split over
// events, so nothing after the limit is read at all.
function redactEvents(result, mask, limit) {
  let left = limit;
  return {
    ...result,
    url: redactUrl(mask(result.url)),
    events: (result.events || []).map((event) => {
      const next = { ...event };
      for (const [name, value] of Object.entries(event)) {
        if (typeof value !== "string" || name === "type") continue;
        next[name] = redactText(mask(mask.cut(value, MAX_READ))).slice(0, name === "data" ? left : 1000);
      }
      if (next.data !== undefined) left -= next.data.length;
      return next;
    }),
  };
}

module.exports = { DEFAULT_BODY, MAX_BODY, checkResponse, bodyLimit, readable, redactEvents, sentView };
