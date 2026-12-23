// Pieces of the response pane that only draw what they are given.
import { el } from "./dom.js";

const REASONS = {
  200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 206: "Partial Content",
  301: "Moved Permanently", 302: "Found", 303: "See Other", 304: "Not Modified", 307: "Temporary Redirect", 308: "Permanent Redirect",
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict",
  413: "Content Too Large", 415: "Unsupported Media Type", 422: "Unprocessable Content", 429: "Too Many Requests",
  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
};

// The result comes first and large: "200 OK  124 ms  1,024 B".
export function statusLine({ tone = "", result, details = [] }) {
  return el("span", { class: ("metrics " + tone).trim() },
    result ? el("b", {}, String(result), REASONS[result] ? el("span", { class: "reason", text: " " + REASONS[result] }) : null) : null,
    details.map((text) => el("span", { text })),
  );
}

export function headerList(headers) {
  return el("dl", { class: "header-list" },
    Object.entries(headers || {}).flatMap(([name, value]) => [el("dt", { text: name }), el("dd", { text: String(value) })]));
}

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
function colored(line) {
  const parts = [];
  let from = 0;
  for (const match of line.matchAll(TOKEN)) {
    const [all, string, colon, literal] = match;
    if (match.index > from) parts.push(line.slice(from, match.index));
    parts.push(el("span", {
      class: string ? (colon ? "t-key" : "t-string") : literal ? "t-literal" : "t-number",
      text: string || all,
    }));
    if (colon) parts.push(colon);
    from = match.index + all.length;
  }
  parts.push(line.slice(from));
  return parts;
}

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

// Line numbers and JSON colors take an element per line, so only for bodies a person can scroll.
export const NUMBERED_LIMIT = 200_000;
export function numberedLines(text) {
  const paint = isJson(text) ? colored : (line) => line;
  const lines = text.split("\n");
  const view = el("pre", { class: "response-body numbered" },
    lines.map((line) => el("span", { class: "line" }, paint(line))));
  view.style.setProperty("--digits", String(lines.length).length);
  return view;
}
