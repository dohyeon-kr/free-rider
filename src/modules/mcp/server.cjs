const http = require("node:http");
const { randomUUID } = require("node:crypto");
const {
  openApiToolDefinitions,
  createOpenApiReviewTools,
} = require("./openapi-review.cjs");
const {requireConfig} = require("../mock/server.cjs");

function mockConfigForWorkspace(state,col){
  return {
    port:state.mockServer?.port||4010,
    upstream:state.mockServer?.upstreams?.[col.id]??"{{baseUrl}}",
    environmentId:state.selectedEnvironments?.[col.id],
    collection:col,
  };
}

const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO_META = "io.modelcontextprotocol/serverInfo";
const PROTOCOL_VERSION_META = "io.modelcontextprotocol/protocolVersion";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 48173;
const DEFAULT_PATH = "/mcp";
const MAX_BODY_BYTES = 1024 * 1024;

function jsonText(value) {
  return [{ type: "text", text: JSON.stringify(value, null, 2) }];
}

function requiredString(args, name) {
  const value = args?.[name];
  if (typeof value !== "string" || !value.trim())
    throw Error(`${name} must be a non-empty string.`);
  return value;
}

function optionalLimit(args, fallback = 20, maximum = 200) {
  if (args?.limit === undefined) return fallback;
  const value = Number(args.limit);
  if (!Number.isInteger(value) || value < 1 || value > maximum)
    throw Error(`limit must be an integer between 1 and ${maximum}.`);
  return value;
}

function hasOwn(value, name) {
  return Object.prototype.hasOwnProperty.call(value || {}, name);
}

function normalizeInterceptors(value = {}) {
  return {
    enabled: value?.enabled === true,
    before: typeof value?.before === "string" ? value.before : "",
    after: typeof value?.after === "string" ? value.after : "",
  };
}

function interceptorPatch(args = {}) {
  const patch = {};
  let changed = false;
  if (hasOwn(args, "enabled")) {
    if (typeof args.enabled !== "boolean") throw Error("enabled must be a boolean.");
    patch.enabled = args.enabled;
    changed = true;
  }
  for (const name of ["before", "after"]) {
    if (!hasOwn(args, name)) continue;
    if (typeof args[name] !== "string") throw Error(`${name} must be a string.`);
    patch[name] = args[name];
    changed = true;
  }
  if (!changed)
    throw Error("At least one of enabled, before, or after must be provided.");
  return patch;
}


const REQUEST_TYPES = new Set(["http", "sse", "websocket"]);
const BODY_TYPES = new Set(["json", "text", "none", "multipart", "form-urlencoded"]);
const AUTH_TYPES = new Set(["inherit", "none", "bearer", "basic"]);
const REQUEST_PATCH_FIELDS = [
  "name",
  "group",
  "type",
  "method",
  "url",
  "query",
  "headers",
  "vars",
  "body",
  "bodyType",
  "form",
  "authConfig",
  "extract",
  "description",
  "sse",
  "websocket",
];

function cloneObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(`${name} must be an object.`);
  return structuredClone(value);
}

function cloneRows(value, name) {
  if (!value || typeof value !== "object")
    throw Error(`${name} must be an object or array.`);
  return structuredClone(value);
}

// Mirrors request() in src/ui/model.js so MCP-created requests are saved and
// rendered exactly like requests created from the app (see request-defaults test).
function newRequest(group = "", type = "http") {
  return {
    id: randomUUID(),
    name: "Untitled Request",
    group,
    type: REQUEST_TYPES.has(type) ? type : "http",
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

function requestPatch(args = {}, { allowEmpty = false } = {}) {
  const patch = {};
  let changed = false;

  for (const name of REQUEST_PATCH_FIELDS) {
    if (!hasOwn(args, name)) continue;
    changed = true;
    const value = args[name];

    if (name === "name") {
      if (typeof value !== "string" || !value.trim())
        throw Error("name must be a non-empty string.");
      patch.name = value.trim();
      continue;
    }

    if (name === "group" || name === "body" || name === "description") {
      if (typeof value !== "string") throw Error(`${name} must be a string.`);
      patch[name] = value;
      continue;
    }

    if (name === "type") {
      if (typeof value !== "string" || !REQUEST_TYPES.has(value))
        throw Error("type must be one of http, sse, or websocket.");
      patch.type = value;
      continue;
    }

    if (name === "method") {
      if (typeof value !== "string" || !value.trim())
        throw Error("method must be a non-empty string.");
      patch.method = value.trim().toUpperCase();
      continue;
    }

    if (name === "url") {
      if (typeof value !== "string" || !value.trim())
        throw Error("url must be a non-empty string.");
      patch.url = value.trim();
      continue;
    }

    if (["query", "headers", "vars", "form"].includes(name)) {
      patch[name] = cloneRows(value, name);
      continue;
    }

    if (name === "bodyType") {
      if (typeof value !== "string" || !BODY_TYPES.has(value))
        throw Error(`bodyType must be one of ${[...BODY_TYPES].join(", ")}.`);
      patch.bodyType = value;
      continue;
    }

    if (name === "authConfig") {
      const next = cloneObject(value, name);
      if (hasOwn(next, "type") && !AUTH_TYPES.has(next.type))
        throw Error("authConfig.type must be one of inherit, none, bearer, or basic.");
      patch.authConfig = next;
      continue;
    }

    if (name === "extract") {
      patch.extract = cloneObject(value, name);
      continue;
    }

    if (name === "sse") {
      const next = cloneObject(value, name);
      if (hasOwn(next, "autoReconnect") && typeof next.autoReconnect !== "boolean")
        throw Error("sse.autoReconnect must be a boolean.");
      patch.sse = next;
      continue;
    }

    if (name === "websocket") {
      const next = cloneObject(value, name);
      if (hasOwn(next, "autoReconnect") && typeof next.autoReconnect !== "boolean")
        throw Error("websocket.autoReconnect must be a boolean.");
      if (
        hasOwn(next, "protocols") &&
        (!Array.isArray(next.protocols) ||
          next.protocols.some((item) => typeof item !== "string"))
      )
        throw Error("websocket.protocols must be an array of strings.");
      if (hasOwn(next, "messages") && !Array.isArray(next.messages))
        throw Error("websocket.messages must be an array.");
      patch.websocket = next;
    }
  }

  if (!changed && !allowEmpty)
    throw Error(
      "At least one editable request field must be provided. Request id and OpenAPI sync metadata cannot be changed through set_request.",
    );
  return patch;
}

function applyRequestPatch(request, patch) {
  const next = { ...request, ...patch };
  for (const name of ["authConfig", "sse", "websocket"]) {
    if (!hasOwn(patch, name)) continue;
    next[name] = {
      ...(request?.[name] && typeof request[name] === "object" ? request[name] : {}),
      ...patch[name],
    };
  }
  return next;
}

function isHttpRequest(request) {
  return !request?.type || request.type === "http";
}

function courseList(collection) {
  const requests = new Map(
    (collection.requests || []).filter(isHttpRequest).map((request) => [request.id, request]),
  );

  if (Array.isArray(collection.rides)) {
    return collection.rides.map((course, courseIndex) => ({
      id: String(course?.id || `course-${courseIndex + 1}`),
      name: String(course?.name || `Course ${courseIndex + 1}`),
      stopOnFailure: course?.stopOnFailure !== false,
      mockScenarioId: String(course?.mockScenarioId||""),
      steps: (Array.isArray(course?.steps) ? course.steps : [])
        .map((step, stepIndex) =>
          typeof step === "string"
            ? { id: `step-${stepIndex + 1}`, requestId: step }
            : {
                id: String(step?.id || `step-${stepIndex + 1}`),
                requestId: step?.requestId,
              },
        )
        .filter((step) => requests.has(step.requestId)),
    }));
  }

  const legacy = Array.isArray(collection.runPlan) ? collection.runPlan : [];
  if (!legacy.length) return [];

  return [
    {
      id: "legacy-course",
      name: "Course 1",
      stopOnFailure: collection.stopOnFailure !== false,
      mockScenarioId: "",
      steps: legacy
        .filter((item) => item?.enabled && requests.has(item.id))
        .map((item, index) => ({
          id: `legacy-step-${index + 1}`,
          requestId: item.id,
        })),
    },
  ];
}

function materializeCourses(collection) {
  if (!Array.isArray(collection.rides)) {
    collection.rides = courseList(collection).map((course) => ({
      ...course,
      steps: course.steps.map((step) => ({ ...step })),
    }));
    delete collection.runPlan;
    delete collection.stopOnFailure;
  }
  return collection.rides;
}

function courseView(collection, course) {
  return {
    id: course.id,
    name: course.name,
    stopOnFailure: course.stopOnFailure !== false,
    mockScenarioId: course.mockScenarioId||"",
    steps: (course.steps || []).map((step) => {
      const request = (collection.requests || []).find((item) => item.id === step.requestId);
      return {
        id: step.id,
        requestId: step.requestId,
        name: request?.name || "",
        method: request?.method || "",
        url: request?.url || "",
      };
    }),
  };
}

const REDACTED = "[REDACTED]";
const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-access-token",
  "api-key",
]);
const SENSITIVE_FIELD_NAME =
  /(^|[_-])(password|passwd|token|secret|api[_-]?key|authorization|credential|signature)([_-]|$)/i;

function redactHeaders(headers) {
  if (Array.isArray(headers))
    return headers.map((entry) => {
      if (!Array.isArray(entry) || entry.length < 2) return entry;
      return [
        entry[0],
        SENSITIVE_HEADER_NAMES.has(String(entry[0]).toLowerCase()) ? REDACTED : entry[1],
      ];
    });
  if (!headers || typeof headers !== "object") return headers || {};
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      SENSITIVE_HEADER_NAMES.has(name.toLowerCase()) ? REDACTED : value,
    ]),
  );
}

function redactObject(value) {
  if (Array.isArray(value)) return value.map(redactObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_FIELD_NAME.test(key) ? REDACTED : redactObject(item),
    ]),
  );
}

function redactBody(body) {
  if (body && typeof body === "object") return redactObject(body);
  if (typeof body !== "string") return body;
  const trimmed = body.trim();
  if (!trimmed || !["{", "["].includes(trimmed[0])) return body;
  try {
    return JSON.stringify(redactObject(JSON.parse(body)), null, 2);
  } catch {
    return body;
  }
}

function redactUrl(value) {
  const text = String(value || "");
  try {
    const url = new URL(text);
    for (const name of [...url.searchParams.keys()])
      if (SENSITIVE_FIELD_NAME.test(name)) url.searchParams.set(name, REDACTED);
    return url.href;
  } catch {
    return text;
  }
}

function redactCookieList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((cookie) => {
    if (typeof cookie === "string") return REDACTED;
    if (!cookie || typeof cookie !== "object") return cookie;
    return { ...cookie, value: REDACTED };
  });
}

function redactNetworkEntry(entry) {
  const safe = structuredClone(entry || {});
  safe.request = {
    ...(safe.request || {}),
    url: redactUrl(safe.request?.url),
    headers: redactHeaders(safe.request?.headers),
    body: redactBody(safe.request?.body),
  };
  safe.response = {
    ...(safe.response || {}),
    headers: redactHeaders(safe.response?.headers),
    body: redactBody(safe.response?.body),
  };
  safe.cookies = {
    request: redactCookieList(safe.cookies?.request),
    current: redactCookieList(safe.cookies?.current),
    setCookie: redactCookieList(safe.cookies?.setCookie),
  };
  safe.sensitiveFieldsRedacted = true;
  return safe;
}

function historyEntries(entries, args = {}) {
  let result = Array.isArray(entries) ? entries : [];
  const collectionId = typeof args.collectionId === "string" ? args.collectionId.trim() : "";
  const requestId = typeof args.requestId === "string" ? args.requestId.trim() : "";
  const method = typeof args.method === "string" ? args.method.trim().toUpperCase() : "";
  const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";

  if (collectionId) result = result.filter((entry) => entry.collectionId === collectionId);
  if (requestId) result = result.filter((entry) => entry.requestId === requestId);
  if (method)
    result = result.filter(
      (entry) => String(entry.request?.method || "").toUpperCase() === method,
    );
  if (args.status !== undefined) {
    const status = Number(args.status);
    if (!Number.isInteger(status) || status < 0 || status > 599)
      throw Error("status must be an integer between 0 and 599.");
    result = result.filter((entry) => Number(entry.response?.status || 0) === status);
  }
  if (args.since !== undefined) {
    const since = Number(args.since);
    if (!Number.isFinite(since) || since < 0)
      throw Error("since must be a non-negative timestamp in milliseconds.");
    result = result.filter((entry) => Number(entry.at || 0) >= since);
  }
  if (search)
    result = result.filter((entry) =>
      [
        entry.name,
        entry.collectionTitle,
        entry.collectionId,
        entry.requestId,
        entry.request?.url,
        entry.response?.error,
      ]
        .some((value) => String(value || "").toLowerCase().includes(search)),
    );
  return result;
}

function toolDefinitions() {
  return [
    {
      name: "list_collections",
      description: "List Free Rider collections and their request/environment counts without exposing environment values or interceptor source.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "list_requests",
      description: "List requests in a Free Rider collection.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "get_request",
      description: "Read one saved Free Rider request, including URL, headers, body, bodyType, form-urlencoded rows (form), auth, variables and assertions.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          requestId: { type: "string" },
        },
        required: ["collectionId", "requestId"],
        additionalProperties: false,
      },
    },
    {
      name: "set_request",
      description: "Create or patch and save one Free Rider request. Omit requestId to create a new request (app defaults fill omitted fields) and read its id from the response; provide requestId to patch an existing one. Omitted editable fields are preserved; request id and OpenAPI sync metadata are never changed. For bodyType form-urlencoded, put key/value rows in form; values are URL-encoded and Content-Type: application/x-www-form-urlencoded is added at send time unless a Content-Type header is set. Free Rider must have no unsaved UI changes.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          requestId: { type: "string" },
          name: { type: "string" },
          group: { type: "string" },
          type: { type: "string", enum: ["http", "sse", "websocket"] },
          method: { type: "string" },
          url: { type: "string" },
          query: { anyOf: [{ type: "array" }, { type: "object" }] },
          headers: { anyOf: [{ type: "array" }, { type: "object" }] },
          vars: { anyOf: [{ type: "array" }, { type: "object" }] },
          body: { type: "string" },
          bodyType: { type: "string", enum: [...BODY_TYPES] },
          form: {
            anyOf: [{ type: "array" }, { type: "object" }],
            description: "form-urlencoded fields as [{ key, value, enabled }] or { key: value }. Store raw values; do not pre-encode.",
          },
          authConfig: { type: "object" },
          extract: { type: "object" },
          description: { type: "string" },
          sse: { type: "object" },
          websocket: { type: "object" },
        },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "get_collection_interceptors",
      description: "Read a collection's saved Before Request and After Response interceptor configuration, including script source.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "set_collection_interceptors",
      description: "Patch and save a collection's Before Request and After Response interceptors. Omitted fields are preserved. Free Rider must have no unsaved UI changes.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          enabled: { type: "boolean" },
          before: { type: "string" },
          after: { type: "string" },
        },
        required: ["collectionId"],
        anyOf: [
          { required: ["enabled"] },
          { required: ["before"] },
          { required: ["after"] },
        ],
        additionalProperties: false,
      },
    },
    {
      name: "list_courses",
      description: "List saved Courses in a Free Rider collection. A Course is an ordered sequence of saved HTTP requests that can be ridden.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "get_course",
      description: "Read one saved Course with its ordered endpoint steps.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          courseId: { type: "string" },
        },
        required: ["collectionId", "courseId"],
        additionalProperties: false,
      },
    },
    {
      name: "set_course",
      description: "Create or replace a Course from an ordered requestIds array. Duplicate request ids are allowed. Free Rider must have no unsaved UI changes.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          courseId: { type: "string" },
          name: { type: "string" },
          requestIds: {
            type: "array",
            items: { type: "string" },
          },
          stopOnFailure: { type: "boolean" },
          mockScenarioId: { type: "string" },
        },
        required: ["collectionId", "requestIds"],
        additionalProperties: false,
      },
    },
    {
      name: "delete_course",
      description: "Delete a saved Course. Free Rider must have no unsaved UI changes.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          courseId: { type: "string" },
        },
        required: ["collectionId", "courseId"],
        additionalProperties: false,
      },
    },
    {
      name: "ride_course",
      description: "Ride a saved Course by executing its HTTP requests in order with the selected saved environment. Honors the Course stop-on-failure setting.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          courseId: { type: "string" },
          environmentId: { type: "string" },
        },
        required: ["collectionId", "courseId"],
        additionalProperties: false,
      },
    },
    {
      name: "send_request",
      description: "Execute one saved Free Rider request with a saved environment and the collection's Before Request / After Response interceptors.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          requestId: { type: "string" },
          environmentId: { type: "string" },
        },
        required: ["collectionId", "requestId"],
        additionalProperties: false,
      },
    },
    {
      name:"get_mock_server",
      description:"Inspect local Mock server status and the saved collection's named scenario profiles without exposing upstream credentials or response bodies.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"list_mock_rules",
      description:"List saved Mock rules as non-secret summaries with indices for editing. Response bodies and values in conditional predicates are omitted.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"start_mock_server",
      description:"Start local Mock Proxy for a saved collection using saved port and upstream. Does not expose a remote listener. Save UI edits first.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"stop_mock_server",
      description:"Stop the local Mock Proxy HTTP server.",
      inputSchema:{type:"object",properties:{},additionalProperties:false},
    },
    {
      name:"select_mock_scenario",
      description:"Select a saved named Mock scenario for the running server. Empty scenarioId selects the default rules. This is runtime-only.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"}},
        required:["collectionId","scenarioId"],additionalProperties:false},
    },
    {
      name:"set_mock_scenario",
      description:"Create or rename a named Mock scenario in a saved collection. Omit scenarioId to create; provide it to rename. Requires a clean saved workspace.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"},name:{type:"string"}},
        required:["collectionId","name"],additionalProperties:false},
    },
    {
      name:"delete_mock_scenario",
      description:"Delete a saved Mock scenario, its scoped rules and Course bindings. Requires no unsaved UI changes.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"}},
        required:["collectionId","scenarioId"],additionalProperties:false},
    },
    {
      name:"delete_mock_rule",
      description:"Delete a Mock rule by zero-based index. Requires no unsaved UI changes.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},index:{type:"integer",minimum:0}},
        required:["collectionId","index"],additionalProperties:false},
    },
    {
      name:"set_mock_rule",
      description:"Create or replace one Mock rule in a saved collection. Pass zero-based index to replace; omit index to append. Validate rules and save UI edits first.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},index:{type:"integer",minimum:0},
        rule:{type:"object"}},required:["collectionId","rule"],additionalProperties:false},
    },
    {
      name: "list_network_history",
      description:
        "List recent Free Rider Network-tab history as compact summaries. Supports collection/request/method/status/time/text filters. Use get_network_entry for redacted details.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 200 },
          collectionId: { type: "string" },
          requestId: { type: "string" },
          method: { type: "string" },
          status: { type: "integer", minimum: 0, maximum: 599 },
          since: { type: "number", minimum: 0 },
          search: { type: "string" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "get_network_entry",
      description:
        "Read one Free Rider Network-tab history entry by id. Authorization, cookies, API keys, credential-like query parameters and JSON credential fields are redacted.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
    },
    ...openApiToolDefinitions(),
  ];
}

function createMcpServer(options) {
  const {
    name = "free-rider",
    version = "0.0.0",
    loadWorkspace,
    runSavedRequest,
    loadNetworkHistory,
    saveCollectionInterceptors,
    saveWorkspace,
    mockState,
    mockStart,
    mockStop,
    mockSelectScenario,
    mockAcquireScenario,
    mockReleaseScenario,
    mockUpdate,
    hasUnsavedChanges,
    reloadWorkspace,
  } = options;
  if (typeof loadWorkspace !== "function") throw Error("loadWorkspace is required.");
  if (typeof runSavedRequest !== "function") throw Error("runSavedRequest is required.");
  if (typeof loadNetworkHistory !== "function") throw Error("loadNetworkHistory is required.");
  if (typeof saveCollectionInterceptors !== "function")
    throw Error("saveCollectionInterceptors is required.");

  const openApiReview = createOpenApiReviewTools(options);
  const serverInfo = { name, version };
  const capabilities = { tools: {} };
  const instructions =
    "Free Rider exposes the saved API workspace and recent network history. " +
    "Use list tools before selecting ids. Environment values are not returned by list tools. " +
    "Read a request with get_request before patching it with set_request; omit requestId in set_request to create a request; request writes preserve ids/OpenAPI sync metadata and require the app to have no unsaved UI changes. " +
    "Read collection interceptors before patching them; interceptor writes require the app to have no unsaved UI changes. " +
    "Courses are saved ordered HTTP request sequences; use set_course to configure them and ride_course to execute them. " +
    "OpenAPI sources can be inspected, linked, unlinked, reviewed, and selectively applied; source writes require a saved workspace. " +
    "Network history details redact common credentials, cookies, API keys, and token-like fields. " +
    "Use review_openapi before apply_openapi_review and resolve every selected conflict explicitly.";

  function stamp(result, modern, cacheable = false) {
    if (!modern) return result;
    return {
      ...result,
      ...(cacheable ? { ttlMs: 0, cacheScope: "private" } : {}),
      resultType: "complete",
      _meta: {
        ...(result?._meta || {}),
        [SERVER_INFO_META]: serverInfo,
      },
    };
  }

  async function workspace() {
    const value = await loadWorkspace();
    return value && Array.isArray(value.collections) ? value : { collections: [] };
  }

  function collectionById(state, collectionId) {
    const collection = state.collections.find((item) => item.id === collectionId);
    if (!collection) throw Error(`Collection not found: ${collectionId}`);
    return collection;
  }

  function requestById(collection, requestId) {
    const request = (collection.requests || []).find((item) => item.id === requestId);
    if (!request) throw Error(`Request not found: ${requestId}`);
    return request;
  }

  function interceptorsFor(state, collection) {
    return normalizeInterceptors(collection.interceptors || state.globalScripts || {});
  }

  async function callTool(name, args = {}) {
    if (name === "list_collections") {
      const state = await workspace();
      return state.collections.map((collection) => ({
        id: collection.id,
        title: collection.title,
        description: collection.description || "",
        requestCount: collection.requests?.length || 0,
        courseCount: courseList(collection).length,
        interceptorsEnabled: interceptorsFor(state, collection).enabled,
        openApiLinked: !!(collection.sourceFile || String(collection.source || "").trim()),
        openApiSourceType: collection.sourceFile
          ? "file"
          : String(collection.source || "").trim()
            ? "url"
            : "none",
        environments: (collection.environments || []).map((environment) => ({
          id: environment.id,
          name: environment.name,
        })),
      }));
    }

    if (name === "list_requests") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      return (collection.requests || []).map((request) => ({
        id: request.id,
        name: request.name,
        group: request.group || "",
        method: request.method,
        url: request.url,
      }));
    }

    if (name === "get_request") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      return requestById(collection, requiredString(args, "requestId"));
    }


    if (name === "set_request") {
      if (typeof saveWorkspace !== "function") throw Error("Request persistence is unavailable.");
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing requests through MCP.");

      const state = await workspace();
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing requests through MCP.");

      const collection = collectionById(state, requiredString(args, "collectionId"));
      let next;
      if (args.requestId === undefined) {
        const patch = requestPatch(args, { allowEmpty: true });
        next = applyRequestPatch(newRequest(patch.group || "", patch.type), patch);
        collection.requests = Array.isArray(collection.requests) ? collection.requests : [];
        collection.requests.push(next);
      } else {
        const requestId = requiredString(args, "requestId");
        const index = (collection.requests || []).findIndex((item) => item.id === requestId);
        if (index < 0)
          throw Error(`Request not found: ${requestId}. Omit requestId to create a new request.`);
        next = applyRequestPatch(collection.requests[index], requestPatch(args));
        collection.requests[index] = next;
      }

      await saveWorkspace(state);
      if (typeof reloadWorkspace === "function") await reloadWorkspace();
      return next;
    }

    if (name === "get_collection_interceptors") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      return interceptorsFor(state, collection);
    }

    if (name === "set_collection_interceptors") {
      const state = await workspace();
      const collectionId = requiredString(args, "collectionId");
      const collection = collectionById(state, collectionId);
      const next = {
        ...interceptorsFor(state, collection),
        ...interceptorPatch(args),
      };
      const saved = await saveCollectionInterceptors({
        collectionId,
        interceptors: next,
      });
      return normalizeInterceptors(saved || next);
    }

    if (name === "list_courses") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      return courseList(collection).map((course) => ({
        id: course.id,
        name: course.name,
        stepCount: course.steps.length,
        stopOnFailure: course.stopOnFailure !== false,
        mockScenarioId: course.mockScenarioId||"",
      }));
    }

    if (name === "get_course") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      const courseId = requiredString(args, "courseId");
      const course = courseList(collection).find((item) => item.id === courseId);
      if (!course) throw Error(`Course not found: ${courseId}`);
      return courseView(collection, course);
    }

    if (name === "set_course") {
      if (typeof saveWorkspace !== "function") throw Error("Course persistence is unavailable.");
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing Courses through MCP.");

      const state = await workspace();
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing Courses through MCP.");

      const collection = collectionById(state, requiredString(args, "collectionId"));
      if (!Array.isArray(args.requestIds))
        throw Error("requestIds must be an array of saved HTTP request ids.");

      const httpRequests = new Map(
        (collection.requests || []).filter(isHttpRequest).map((request) => [request.id, request]),
      );
      const requestIds = args.requestIds.map((requestId, index) => {
        if (typeof requestId !== "string" || !requestId.trim())
          throw Error(`requestIds[${index}] must be a non-empty string.`);
        if (!httpRequests.has(requestId))
          throw Error(`HTTP request not found: ${requestId}`);
        return requestId;
      });

      const courses = materializeCourses(collection);
      const courseId =
        args.courseId === undefined ? "" : requiredString(args, "courseId");
      let course = courseId
        ? courses.find((item) => item.id === courseId)
        : null;
      if (courseId && !course) throw Error(`Course not found: ${courseId}`);

      if (!course) {
        course = {
          id: randomUUID(),
          name: `Course ${courses.length + 1}`,
          steps: [],
          stopOnFailure: true,
        };
        courses.push(course);
      }

      if (args.name !== undefined) {
        if (typeof args.name !== "string" || !args.name.trim())
          throw Error("name must be a non-empty string.");
        course.name = args.name.trim();
      }
      if(args.mockScenarioId!==undefined){
        if(typeof args.mockScenarioId!=="string"||
          (args.mockScenarioId && !collection.mock?.scenarios?.some(s=>s.id===args.mockScenarioId)))
          throw Error("Unknown Mock scenario: "+args.mockScenarioId);
        course.mockScenarioId=args.mockScenarioId;
      }
      if (args.stopOnFailure !== undefined) {
        if (typeof args.stopOnFailure !== "boolean")
          throw Error("stopOnFailure must be a boolean.");
        course.stopOnFailure = args.stopOnFailure;
      }
      course.steps = requestIds.map((requestId) => ({
        id: randomUUID(),
        requestId,
      }));
      collection.activeRideId = course.id;

      await saveWorkspace(state);
      if (typeof reloadWorkspace === "function") await reloadWorkspace();
      return courseView(collection, course);
    }

    if (name === "delete_course") {
      if (typeof saveWorkspace !== "function") throw Error("Course persistence is unavailable.");
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing Courses through MCP.");

      const state = await workspace();
      if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
        throw Error("Save the Free Rider workspace before changing Courses through MCP.");

      const collection = collectionById(state, requiredString(args, "collectionId"));
      const courseId = requiredString(args, "courseId");
      const courses = materializeCourses(collection);
      const index = courses.findIndex((item) => item.id === courseId);
      if (index < 0) throw Error(`Course not found: ${courseId}`);
      courses.splice(index, 1);
      if (collection.activeRideId === courseId)
        collection.activeRideId = courses[0]?.id;

      await saveWorkspace(state);
      if (typeof reloadWorkspace === "function") await reloadWorkspace();
      return { deleted: true, courseId, remaining: courses.length };
    }

    if (name === "send_request") {
      return runSavedRequest({
        collectionId: requiredString(args, "collectionId"),
        requestId: requiredString(args, "requestId"),
        environmentId:
          args.environmentId === undefined ? undefined : requiredString(args, "environmentId"),
      });
    }

    if (name === "ride_course") {
      const state = await workspace();
      const collectionId = requiredString(args, "collectionId");
      const collection = collectionById(state, collectionId);
      const courseId = requiredString(args, "courseId");
      const course = courseList(collection).find((item) => item.id === courseId);
      if (!course) throw Error(`Course not found: ${courseId}`);

      const environmentId =
        args.environmentId === undefined ? undefined : requiredString(args, "environmentId");
      const steps = [];
      let failed = 0;
      let scenarioLease=null;
      if(course.mockScenarioId){
        if(typeof mockState!=="function"||typeof mockAcquireScenario!=="function"||
           typeof mockReleaseScenario!=="function")
          throw Error("Mock scenario lease bridge is unavailable.");
        const mock=await mockState();
        if(!mock.enabled||mock.collectionId!==collectionId)
          throw Error("Start the Mock server for this collection before riding its scenario-bound Course.");
        if(!collection.mock?.scenarios?.some(x=>x.id===course.mockScenarioId))
          throw Error("Course references a missing Mock scenario.");
        scenarioLease=await mockAcquireScenario(course.mockScenarioId);
      }
      try {
      for (const step of course.steps) {
        const request = requestById(collection, step.requestId);
        let result = null;
        let error = "";
        try {
          result = await runSavedRequest({
            collectionId,
            requestId: request.id,
            environmentId,
          });
        } catch (cause) {
          error = cause?.message || String(cause);
        }

        const stepFailed =
          !!error ||
          !result ||
          !!result.scriptError ||
          !result.status ||
          result.status >= 400;
        if (stepFailed) failed += 1;

        steps.push({
          stepId: step.id,
          requestId: request.id,
          name: request.name || "",
          method: request.method || "",
          url: request.url || "",
          status: result?.status || 0,
          statusText: result?.statusText || "",
          elapsed: result?.elapsed || 0,
          error: error || result?.error || "",
          scriptError: result?.scriptError ? String(result.scriptError) : "",
          passed: !stepFailed,
        });

        if (stepFailed && course.stopOnFailure !== false) break;
      }
      }finally{
        if(scenarioLease)await mockReleaseScenario(scenarioLease.token);
      }

      return {
        courseId: course.id,
        courseName: course.name,
        state:
          failed > 0
            ? "failed"
            : steps.length === course.steps.length
              ? "passed"
              : "stopped",
        total: course.steps.length,
        completed: steps.length,
        failed,
        stopOnFailure: course.stopOnFailure !== false,
        steps,
      };
    }

    if(["get_mock_server","list_mock_rules","start_mock_server","select_mock_scenario","set_mock_scenario","delete_mock_scenario","set_mock_rule","delete_mock_rule","stop_mock_server"].includes(name)){
      if(typeof mockState!=="function")throw Error("Mock server bridge is unavailable.");
      if(name==="stop_mock_server"){
        if(typeof mockStop!=="function")throw Error("Mock server bridge is unavailable.");
        return mockStop();
      }
      const state=await workspace();
      const collectionId=requiredString(args,"collectionId");
      const col=collectionById(state,collectionId);
      const status=await mockState();
      if(name==="get_mock_server")return {
        ...status,scenarios:(col.mock?.scenarios||[]).map(x=>({id:x.id,name:x.name})),
        storedRuleCount:col.mock?.rules?.length||0,
        portConfigured:state.mockServer?.port||4010,
        upstreamConfigured:(()=>{
          try{return !!requireConfig(mockConfigForWorkspace(state,col)).upstream;}
          catch{return false;}
        })(),
      };
      if(name==="list_mock_rules")return (col.mock?.rules||[]).map((rule,index)=>({
        index,method:rule.method,path:rule.path,mode:rule.mode,scenarioId:rule.scenarioId||"",
        enabled:rule.enabled!==false,hasConditions:!!rule.when&&Object.keys(rule.when).length>0,
        status:rule.status||200,responseMode:rule.responseMode||"",
        delayMs:rule.delayMs||0,fault:rule.fault||"none",
      }));
      if(name==="start_mock_server"){
        if(typeof mockStart!=="function")throw Error("Mock start bridge is unavailable.");
        if(hasUnsavedChanges?.())throw Error("Save Free Rider workspace before starting Mock via MCP.");
        const config=mockConfigForWorkspace(state,col);
        requireConfig(config);
        return mockStart(config);
      }
      if(name==="select_mock_scenario"){
        if(typeof mockSelectScenario!=="function")throw Error("Mock scenario bridge is unavailable.");
        if(!status.enabled||status.collectionId!==collectionId)
          throw Error("Start the Mock server for this collection first.");
        if(typeof args.scenarioId!=="string")throw Error("scenarioId must be a string.");
        return mockSelectScenario(args.scenarioId);
      }
      if(typeof saveWorkspace!=="function")throw Error("Mock persistence is unavailable.");
      if(status.enabled&&status.collectionId===collectionId&&status.scenarioLocked)
        throw Error("Cannot edit Mock rules or profiles during a scenario-bound Course.");
      if(hasUnsavedChanges?.())throw Error("Save the Free Rider workspace before editing Mock through MCP.");
      col.mock ||= {rules:[],scenarios:[]};
      col.mock.rules ||= [];
      col.mock.scenarios ||= [];
      let result;
      if(name==="delete_mock_scenario"){
        const id=requiredString(args,"scenarioId");
        const index=col.mock.scenarios.findIndex(x=>x.id===id);
        if(index<0)throw Error("Mock scenario not found: "+id);
        const [removed]=col.mock.scenarios.splice(index,1);
        col.mock.rules=col.mock.rules.filter(x=>x.scenarioId!==id);
        for(const course of col.rides||[])
          if(course.mockScenarioId===id)course.mockScenarioId="";
        result={deleted:true,scenarioId:removed.id};
      }else if(name==="delete_mock_rule"){
        const index=args.index;
        if(!Number.isInteger(index)||index<0||index>=col.mock.rules.length)
          throw Error("Invalid Mock rule index.");
        const [removed]=col.mock.rules.splice(index,1);
        result={deleted:true,index,method:removed.method,path:removed.path};
      }else if(name==="set_mock_scenario"){
        if(typeof args.name!=="string"||!args.name.trim()||args.name.length>100)
          throw Error("name must be 1-100 characters.");
        if(args.scenarioId===undefined){
          const item={id:randomUUID(),name:args.name.trim()};
          col.mock.scenarios.push(item);
          result=item;
        }else{
          const id=requiredString(args,"scenarioId");
          const item=col.mock.scenarios.find(x=>x.id===id);
          if(!item)throw Error("Mock scenario not found: "+id);
          item.name=args.name.trim();
          result=item;
        }
      }else{
        if(!args.rule||typeof args.rule!=="object"||Array.isArray(args.rule))
          throw Error("rule must be a Mock rule object.");
        const index=args.index;
        if(index!==undefined && (!Number.isInteger(index)||index<0||index>=col.mock.rules.length))
          throw Error("Invalid Mock rule index.");
        const rule=structuredClone(args.rule);
        if(index===undefined)col.mock.rules.push(rule);
        else col.mock.rules[index]=rule;
        result={index:index??col.mock.rules.length-1,method:rule.method,path:rule.path,scenarioId:rule.scenarioId||""};
      }
      const config=mockConfigForWorkspace(state,col);
      requireConfig(config);
      if(hasUnsavedChanges?.())throw Error("Workspace changed while editing Mock.");
      await saveWorkspace(state);
      if(status.enabled&&status.collectionId===col.id&&typeof mockUpdate==="function")
        await mockUpdate(config);
      if(typeof reloadWorkspace==="function")await reloadWorkspace();
      return result;
    }

    if (name === "list_network_history") {
      const limit = optionalLimit(args);
      const entries = historyEntries(await loadNetworkHistory(), args);
      return entries.slice(0, limit).map((entry) => ({
        id: entry.id,
        at: entry.at,
        collectionId: entry.collectionId || "",
        collectionTitle: entry.collectionTitle || "",
        requestId: entry.requestId || "",
        name: entry.name || "",
        method: entry.request?.method || "",
        url: redactUrl(entry.request?.url),
        status: entry.response?.status || 0,
        elapsed: entry.response?.elapsed || entry.timing?.total || 0,
        error: entry.response?.error || "",
      }));
    }

    if (name === "get_network_entry") {
      const id = requiredString(args, "id");
      const entries = await loadNetworkHistory();
      const entry = entries.find((item) => item.id === id);
      if (!entry) throw Error(`Network entry not found: ${id}`);
      return redactNetworkEntry(entry);
    }

    if (openApiReview.has(name)) return openApiReview.call(name, args);

    throw Error(`Unknown tool: ${name}`);
  }

  async function handle(message, context = {}) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return message?.id === undefined
        ? null
        : { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
    }
    if (message.id === undefined) return null;

    const modern =
      context.protocolVersion === MODERN_VERSION ||
      message.params?._meta?.[PROTOCOL_VERSION_META] === MODERN_VERSION;

    try {
      if (message.method === "server/discover") {
        return {
          jsonrpc: "2.0",
          id: message.id,
          result: stamp(
            {
              supportedVersions: [MODERN_VERSION],
              capabilities,
              instructions,
            },
            true,
            true,
          ),
        };
      }

      if (message.method === "initialize") {
        const requested = message.params?.protocolVersion;
        const protocolVersion = LEGACY_VERSIONS.includes(requested)
          ? requested
          : LEGACY_VERSIONS[0];
        return {
          jsonrpc: "2.0",
          id: message.id,
          result: { protocolVersion, capabilities, serverInfo, instructions },
        };
      }

      if (message.method === "tools/list") {
        return {
          jsonrpc: "2.0",
          id: message.id,
          result: stamp({ tools: toolDefinitions() }, modern, true),
        };
      }

      if (message.method === "tools/call") {
        const toolName = requiredString(message.params, "name");
        try {
          const value = await callTool(toolName, message.params?.arguments || {});
          return {
            jsonrpc: "2.0",
            id: message.id,
            result: stamp({ content: jsonText(value) }, modern),
          };
        } catch (error) {
          return {
            jsonrpc: "2.0",
            id: message.id,
            result: stamp(
              {
                content: [{ type: "text", text: error?.message || String(error) }],
                isError: true,
              },
              modern,
            ),
          };
        }
      }

      if (message.method === "ping") {
        if (modern)
          return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } };
        return { jsonrpc: "2.0", id: message.id, result: {} };
      }

      return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32602, message: error?.message || String(error) },
      };
    }
  }

  return { handle, tools: toolDefinitions() };
}

function errorResponse(id, code, message, data) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  };
}

function requestName(message) {
  if (message?.method === "tools/call" || message?.method === "prompts/get")
    return message.params?.name;
  if (message?.method === "resources/read") return message.params?.uri;
  return undefined;
}

function allowedOrigin(origin) {
  if (!origin) return true;
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(Error("Request body too large."), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) throw Object.assign(Error("Request body is required."), { statusCode: 400 });
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function validateProtocolRequest(req, message) {
  const headerVersion = req.headers["mcp-protocol-version"];
  const metaVersion = message?.params?._meta?.[PROTOCOL_VERSION_META];
  const known = new Set([MODERN_VERSION, ...LEGACY_VERSIONS]);

  for (const requested of [headerVersion, metaVersion]) {
    if (requested && !known.has(requested)) {
      return {
        status: 400,
        response: errorResponse(message?.id, -32022, "Unsupported protocol version", {
          supported: [MODERN_VERSION, ...LEGACY_VERSIONS],
          requested,
        }),
      };
    }
  }

  const modern = headerVersion === MODERN_VERSION || metaVersion === MODERN_VERSION;
  if (!modern) return { protocolVersion: headerVersion || metaVersion || "2025-03-26" };

  if (headerVersion !== MODERN_VERSION || metaVersion !== MODERN_VERSION) {
    return {
      status: 400,
      response: errorResponse(message?.id, -32020, "Header mismatch", {
        header: headerVersion || null,
        body: metaVersion || null,
      }),
    };
  }

  const methodHeader = req.headers["mcp-method"];
  if (methodHeader !== message?.method) {
    return {
      status: 400,
      response: errorResponse(message?.id, -32020, "Header mismatch", {
        header: methodHeader || null,
        body: message?.method || null,
      }),
    };
  }

  const expectedName = requestName(message);
  if (expectedName !== undefined && req.headers["mcp-name"] !== String(expectedName)) {
    return {
      status: 400,
      response: errorResponse(message?.id, -32020, "Header mismatch", {
        header: req.headers["mcp-name"] || null,
        body: expectedName,
      }),
    };
  }

  return { protocolVersion: MODERN_VERSION };
}

function createLocalMcpHttpServer(rpc, options = {}) {
  const host = options.host || DEFAULT_HOST;
  const port = options.port || DEFAULT_PORT;
  const endpointPath = options.path || DEFAULT_PATH;
  let server = null;

  function status() {
    const address = server?.address();
    return {
      enabled: !!server,
      host,
      port: typeof address === "object" && address ? address.port : port,
      url: server ? `http://${host}:${typeof address === "object" && address ? address.port : port}${endpointPath}` : "",
    };
  }

  async function start() {
    if (server) return status();
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");

      if (url.pathname !== endpointPath) {
        res.writeHead(404).end();
        return;
      }
      if (!allowedOrigin(req.headers.origin)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify(errorResponse(null, -32600, "Forbidden origin")));
        return;
      }
      if (req.method === "GET") {
        res.writeHead(405, { Allow: "POST" }).end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" }).end();
        return;
      }
      if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
        res.writeHead(415).end();
        return;
      }

      let message;
      try {
        message = await readJson(req);
      } catch (error) {
        const statusCode = error.statusCode || (error instanceof SyntaxError ? 400 : 500);
        res.writeHead(statusCode, { "Content-Type": "application/json" });
        res.end(JSON.stringify(errorResponse(null, error instanceof SyntaxError ? -32700 : -32600, error.message)));
        return;
      }

      const validation = validateProtocolRequest(req, message);
      if (validation.response) {
        res.writeHead(validation.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(validation.response));
        return;
      }

      const response = await rpc.handle(message, { protocolVersion: validation.protocolVersion });
      if (!response) {
        res.writeHead(202).end();
        return;
      }

      let statusCode = 200;
      if (validation.protocolVersion === MODERN_VERSION && response.error?.code === -32601)
        statusCode = 404;
      res.writeHead(statusCode, {
        "Content-Type": "application/json",
        "MCP-Protocol-Version": validation.protocolVersion,
      });
      res.end(JSON.stringify(response));
    });

    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server = null;
        reject(error);
      };
      server.once("error", onError);
      server.listen(port, host, () => {
        server.off("error", onError);
        resolve();
      });
    });
    return status();
  }

  async function stop() {
    if (!server) return status();
    const current = server;
    server = null;
    await new Promise((resolve, reject) => current.close((error) => (error ? reject(error) : resolve())));
    return status();
  }

  return { start, stop, status };
}

module.exports = {
  MODERN_VERSION,
  LEGACY_VERSIONS,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_PATH,
  createMcpServer,
  createLocalMcpHttpServer,
  newRequest,
  BODY_TYPES,
  toolDefinitions,
  validateProtocolRequest,
};
