import { tr } from "../i18n.mjs";

export const REQUEST_TYPES = Object.freeze(["http", "sse", "websocket"]);
// [value, label] for the request body type selector. "multipart" is rendered by
// ui/multipart-body.js; "form-urlencoded" keeps its rows in request.form.
export const bodyTypes = () => [
  ["json", "JSON"],
  ["text", "Text"],
  ["none", tr("본문 없음")],
  ["multipart", "Multipart / File"],
  ["form-urlencoded", "Form URL Encoded"],
];

export const DEFAULT_BASE_URL = "http://localhost:3000";

export function requestTypeLabel(value) {
  const type = typeof value === "string" ? value : value?.type;
  if (type === "sse") return "SSE";
  if (type === "websocket") return "WS";
  return String(value?.method || "HTTP").toUpperCase();
}

export function collection(title = "Untitled Collection") {
  return {
    id: crypto.randomUUID(),
    version: 3,
    title,
    source: "",
    description: "",
    requests: [],
    mock: { rules: [], scenarios: [] },
    folders: [],
    vars: [],
    headers: [],
    authConfig: { type: "none" },
    interceptors: { enabled: false, before: "", after: "" },
    environments: [
      {
        id: crypto.randomUUID(),
        name: "Local",
        values: { baseUrl: DEFAULT_BASE_URL },
      },
    ],
  };
}

export function request(group = "", type = "http") {
  const normalizedType = REQUEST_TYPES.includes(type) ? type : "http";
  return {
    id: crypto.randomUUID(),
    name: "Untitled Request",
    group,
    type: normalizedType,
    method: "GET",
    url: "{{baseUrl}}/",
    query: [],
    headers: [],
    vars: [],
    body: "",
    bodyType: "json",
    authConfig: { type: "inherit" },
    extract: {},
    sse: { autoReconnect: true },
    websocket: { protocols: [], autoReconnect: true, messages: [] },
    manual: true,
  };
}

export function normalize(c) {
  c.version = 3;
  c.id ||= crypto.randomUUID();
  c.folders ||= [];
  c.mock ||= { rules: [], scenarios: [] };
  c.mock.rules ||= [];
  c.mock.scenarios ||= [];
  c.vars ||= [];
  c.headers ||= [];
  c.authConfig ||= { type: "none" };
  c.interceptors ||= { enabled: false, before: "", after: "" };
  c.interceptors.enabled = !!c.interceptors.enabled;
  c.interceptors.before ||= "";
  c.interceptors.after ||= "";
  c.environments?.forEach((e) => {
    e.id ||= crypto.randomUUID();
  });
  c.environments = c.environments?.length
    ? c.environments
    : collection().environments;
  for (const r of c.requests) {
    if (!REQUEST_TYPES.includes(r.type)) r.type = "http";
    delete r.assertions;
    r.vars ||= [];
    r.query ||= [];
    r.headers ||= [];
    r.authConfig ||= { type: "inherit" };
    r.sse ||= { autoReconnect: true };
    r.sse.autoReconnect = r.sse.autoReconnect !== false;
    r.websocket ||= { protocols: [], autoReconnect: true, messages: [] };
    r.websocket.protocols = Array.isArray(r.websocket.protocols)
      ? r.websocket.protocols
      : String(r.websocket.protocols || "").split(",").map((v) => v.trim()).filter(Boolean);
    r.websocket.autoReconnect = r.websocket.autoReconnect !== false;
    r.websocket.messages ||= [];
  }
  return c;
}

// A copy keeps the same name in every language: "Login", "Login (2)", "Login (3)".
// A longer number, such as the year in "Orders (2024)", is part of the name.
export function copyName(name, items) {
  const base = name.replace(/ \(\d{1,2}\)$/, "");
  const taken = new Set(items.map((item) => item.name));
  let number = 2;
  while (taken.has(`${base} (${number})`)) number += 1;
  return `${base} (${number})`;
}

export function rowList(value) {
  return Array.isArray(value)
    ? value
    : Object.entries(value || {}).map(([key, value]) => ({
        key,
        value: String(value ?? ""),
        enabled: true,
      }));
}
