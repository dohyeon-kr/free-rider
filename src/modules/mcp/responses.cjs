"use strict";

const { validate } = require("../mock/schema.cjs");
const { binaryType } = require("../../ui/response-text.mjs");
const { redactBody, redactCookies, redactHeaders, redactUrl, maskText } = require("./redact.cjs");

const DEFAULT_BODY = 20000;
const MAX_BODY = 500000;
const MAX_PROBLEMS = 20;

const header = (headers, wanted) =>
  String(Object.entries(headers || {}).find(([name]) => name.toLowerCase() === wanted)?.[1] || "");
const isJson = (type) => /(?:^|[/+])json$/i.test(type.split(";")[0].trim());

// Compares a response with what the saved request's OpenAPI operation promises.
function checkResponse(request, response) {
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
  const problems = validate(schema, body);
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
function cutBody(body, mask, limit, offset = 0) {
  const text = mask(redactBody(String(body ?? "")));
  const shown = text.slice(offset, offset + limit);
  return {
    body: shown,
    ...(shown.length < text.length
      ? { bodyCut: `Characters ${offset}-${offset + shown.length} of ${text.length}. Read more with get_last_response and bodyOffset, or raise maxBodyChars.` }
      : {}),
  };
}
function readable(response, mask, limit, offset) {
  const binary = binaryType(response?.headers, response?.body);
  if (binary) return { body: "", bodyCut: `Not text: ${binary}, ${response.bytes || 0} bytes.` };
  return cutBody(response?.body, mask, limit, offset);
}

// The result of a request that was just sent.
function sentView(result, request, mask, limit) {
  if (!result || typeof result !== "object") return result;
  const { headers, setCookies, body, bodyTruncated, request: sent, logs, scriptError, ...rest } = result;
  return {
    ...rest,
    ...(scriptError ? { scriptError: maskText(String(scriptError)) } : {}),
    ...(sent ? { request: { ...sent, url: redactUrl(sent.url), headers: redactHeaders(sent.headers),
      body: sent.body === undefined ? undefined : cutBody(typeof sent.body === "string" ? sent.body : JSON.stringify(sent.body), mask, limit).body } } : {}),
    ...(headers ? { headers: redactHeaders(headers) } : {}),
    ...(setCookies?.length ? { setCookies: redactCookies(setCookies) } : {}),
    ...(logs ? { logs: logs.map((line) => maskText(line)) } : {}),
    ...(body === undefined ? {} : readable(result, mask, limit)),
    ...(request && result.status ? { specCheck: checkResponse(request, result) } : {}),
  };
}

module.exports = { DEFAULT_BODY, MAX_BODY, checkResponse, bodyLimit, readable, sentView };
