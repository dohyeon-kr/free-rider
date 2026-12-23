const http = require("node:http");
const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const {
  openApiToolDefinitions,
  createOpenApiReviewTools,
} = require("./openapi-review.cjs");
const {requireConfig} = require("../mock/server.cjs");
const { resolveRideUpstream, routeRideThroughMockProxy } = require("../../ui/ride-proxy.mjs");
const { mockUpstreamSetting } = require("../../ui/mock-upstream.mjs");
const { mergeAuth } = require("../auth/config.mjs");
const { refusal } = require("./access.cjs");
const { annotate, readsOnly } = require("./annotations.cjs");
const { concurrentToolDefinitions, createConcurrentTools } = require("./concurrent-tools.cjs");
const { createHistoryTools, historyToolDefinitions, maxBodyChars, ruleContent } = require("./history-tools.cjs");
const { GUIDE, GUIDE_URI, getPrompt, promptList } = require("./prompts.cjs");
const { longText, short } = require("./approvals.cjs");
const { createOwn } = require("./own.cjs");
const { effectsOf, withEffects } = require("./effects.cjs");
const { UNCLEAR } = require("./origins.cjs");
const { REDACTED, TOO_MUCH_SECRET, createMasker, redactHeaders, redactNetworkEntry, redactScript, redactSettings, redactText, redactUrl, restoreSettings, valuesIn, workspaceSecrets } = require("./redact.cjs");
const { bodyLimit, redactEvents, sentView } = require("./responses.cjs");
const { changesOf } = require("../workspace/changes.cjs");
const { usedVariables } = require("./variables.cjs");
const { AUTH_HINT, authPatch, createWorkspaceTools, exported, workspaceToolDefinitions } = require("./workspace-tools.cjs");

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
      patch.authConfig = authPatch(value);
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
  if (patch.authConfig) next.authConfig = mergeAuth(request?.authConfig, patch.authConfig);
  for (const name of ["sse", "websocket"]) {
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
      useMockProxy: course?.useMockProxy === true,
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
    useMockProxy: course.useMockProxy === true,
    steps: (course.steps || []).map((step) => {
      const request = (collection.requests || []).find((item) => item.id === step.requestId);
      return {
        id: step.id,
        requestId: step.requestId,
        name: request?.name || "",
        method: request?.method || "",
        url: redactUrl(request?.url),
        extracts: Object.keys(request?.extract || {}),
      };
    }),
  };
}

// Fields where a person would miss what was there before.
const ASK_FIELDS = REQUEST_PATCH_FIELDS.filter((field) => !["name", "group", "description"].includes(field));
const isEmpty = (value) => value === undefined || value === null || value === "" ||
  (typeof value === "object" && !Object.keys(value).length);
function replacedFields(before, after) {
  return ASK_FIELDS.filter((field) => !isEmpty(before[field]) &&
    JSON.stringify(before[field]) !== JSON.stringify(after[field]) &&
    !(field === "authConfig" && ["inherit", "none"].includes(before.authConfig?.type)) &&
    !(["sse", "websocket"].includes(field) && (before.type || "http") === "http"));
}

// Filters what an agent would see anyway. Searching the records themselves would
// tell whether a guessed secret is in there.
function historyEntries(entries, args = {}, mask) {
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
  if (args.failed === true)
    result = result.filter((entry) => !(Number(entry.response?.status) > 0 && entry.response.status < 400) || entry.scriptError);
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
  const shown = (entry) => {
    const { hidden, via, id, at, name } = entry;
    const safe = redactNetworkEntry({ hidden, name, request: { url: entry.request?.url }, response: { error: entry.response?.error || "" } }, mask);
    return {
      id,
      at,
      collectionId: entry.collectionId || "",
      collectionTitle: mask(entry.collectionTitle || ""),
      requestId: entry.requestId || "",
      name: safe.name || "",
      method: entry.request?.method || "",
      url: safe.request.url,
      status: entry.response?.status || 0,
      elapsed: entry.response?.elapsed || entry.timing?.total || 0,
      error: safe.response.error || "",
      ...(entry.environmentName ? { environment: mask(entry.environmentName) } : {}),
      ...(via === "mcp" ? { sentBy: "agent" } : {}),
    };
  };
  const limit = optionalLimit(args), found = [];
  for (const entry of result) {
    if (found.length >= limit) break;
    const item = shown(entry);
    if (!search || [item.name, item.collectionTitle, item.collectionId, item.requestId, item.url, item.error]
      .some((value) => String(value).toLowerCase().includes(search))) found.push(item);
  }
  return found;
}

// Shown to the person at the app: what a field was and what it becomes. The new
// value is shown as the agent wrote it, because that is what is being allowed;
// `mask` hides only what was secret before.
const showValue = (value) => value === undefined || value === "" ? tr("(없음)")
  : typeof value === "string" ? longText(value) : longText(JSON.stringify(value, null, 2));
function changeText(before, after, fields, mask) {
  const old = mask(redactSettings(before)), next = mask(after);
  return (fields || Object.keys(after)).map((field) => `${field}\n- ${showValue(old[field])}\n+ ${showValue(next[field])}`).join("\n\n");
}
const showRule = (rule) => showValue(rule);
const COLLECTION_URI = "free-rider://collections/";
const STEP_BODY = 2000;
const MAX_LISTEN_MS = 30000;
const RULE_SCHEMA = {
  type: "object",
  description: 'For example {"method":"GET","path":"/users/{id}","mode":"mock","status":200,"responseMode":"custom","contentType":"application/json","body":"{\\"id\\":1}"}',
  properties: {
    method: { type: "string", description: "Upper case, such as GET." },
    path: { type: "string", description: "Starts with /. {id} matches one part." },
    mode: { type: "string", enum: ["mock", "proxy"], description: "mock answers by itself, proxy passes the call on." },
    status: { type: "integer", minimum: 200, maximum: 599 },
    responseMode: { type: "string", enum: ["generated", "example", "custom"], description: "From the OpenAPI schema, from its example, or from body." },
    contentType: { type: "string" },
    body: { type: "string", description: "Only for custom: the JSON response body as text." },
    headers: { type: "object", description: "Extra response headers." },
    enabled: { type: "boolean" },
    scenarioId: { type: "string", description: "Only answer while this scenario is selected." },
    when: { type: "object", description: 'Answer only when these match: {"query":{},"headers":{},"body":{}}.' },
    delayMs: { type: "integer", minimum: 0, maximum: 30000 },
    fault: { type: "string", enum: ["none", "timeout", "disconnect"] },
  },
  required: ["method", "path", "mode"],
};

const overrides = { type: "object", description: "Fields to change for this send only, in the form set_request takes: method, url, query, headers, vars, body, bodyType, form, authConfig, extract." };
function toolDefinitions() {
  return annotate([
    {
      name: "list_collections",
      description: "List all collections with ids, request and Course counts, environments and whether an OpenAPI spec is linked. Start here: other tools need these ids.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "list_requests",
      description: "List the saved requests of a collection: id, name, folder (group), method and URL. search filters by name, folder, method or URL.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" }, search: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "get_request",
      description: "Read one saved request: URL, params, headers, body or form rows, auth, extract and its OpenAPI parameters and responses. usedVariables says where each {{variable}} gets its value and which are missing or switched off. Secret values are shown as [REDACTED].",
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
      description: "Create a saved request (omit requestId) or change one (pass requestId). Omitted fields stay as they are; query, headers, vars and form replace the whole list. To hand a value to later requests, set extract. Use {{VARIABLES}} for secrets; a field you read as [REDACTED] can be left out or sent back unchanged. Replacing the user's own content, or changing where a request goes, asks the user in the app. To try a change without saving, use send_request with overrides.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          requestId: { type: "string" },
          name: { type: "string" },
          group: { type: "string", description: "Folder path, such as users/admin." },
          type: { type: "string", enum: ["http", "sse", "websocket"] },
          method: { type: "string" },
          url: { type: "string", description: "For example {{baseUrl}}/users/{{id}}. {{id}} can be a row in query." },
          query: { anyOf: [{ type: "array" }, { type: "object" }], description: "Query and path parameters as [{ key, value, enabled }] or { key: value }." },
          headers: { anyOf: [{ type: "array" }, { type: "object" }], description: "Same form as query. JSON bodies get their Content-Type automatically." },
          vars: { anyOf: [{ type: "array" }, { type: "object" }], description: "Variables only this request uses." },
          body: { type: "string", description: "Body text. JSON must be a string, not an object." },
          bodyType: { type: "string", enum: [...BODY_TYPES] },
          form: {
            anyOf: [{ type: "array" }, { type: "object" }],
            description: "form-urlencoded fields as [{ key, value, enabled }] or { key: value }. Store raw values; do not pre-encode.",
          },
          authConfig: { type: "object", description: AUTH_HINT },
          extract: { type: "object", description: 'Values to save from a 2xx response for later requests, for example {"accessToken":"$.data.accessToken"}. Use them as {{accessToken}}.' },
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
      description: "Read a collection's scripts (interceptors) that run before a request and after its response. Credentials written in the code are hidden.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "set_collection_interceptors",
      description: "Change a collection's before and after scripts (interceptors), or switch them on and off. Omitted fields stay as they are. New code is shown to the user, who is asked in the app every time, because scripts can read secret values. Script API: read the resource free-rider://guide.",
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
      description: "List the Courses of a collection. A Course is a saved order of HTTP requests; running it is called a Ride.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "get_course",
      description: "Read one Course: its requests in order, what each one extracts, and its settings.",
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
      description: "Create a Course (omit courseId) or replace the steps of one. requestIds are saved HTTP requests in the order they run; the same id may appear twice. Values pass from step to step through each request's extract. Changing a Course the user made asks the user in the app.",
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
          mockScenarioId: { type: "string", description: "Run with this Mock scenario. Empty string removes it." },
          useMockProxy: { type: "boolean", description: "Send the steps through the local Mock server." },
        },
        required: ["collectionId", "requestIds"],
        additionalProperties: false,
      },
    },
    {
      name: "delete_course",
      description: "Delete a Course. Its requests stay. The user is asked in the app every time.",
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
      description: "Run a Course: send its requests in order. Each step returns status, saved variable names, script logs, OpenAPI check, the start of the body and an entryId for get_network_entry. Stops at the first failure when stopOnFailure is on. This sends real requests.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          courseId: { type: "string" },
          environmentId: { type: "string" },
          maxBodyChars: { ...maxBodyChars, description: `How much of each response body to return. Default ${STEP_BODY}.` },
        },
        required: ["collectionId", "courseId"],
        additionalProperties: false,
      },
    },
    {
      name: "send_request",
      description: "Send one saved request and return status, headers, body, saved variable names, script logs and the OpenAPI check. overrides changes fields for this one send without saving, which is the way to try a fix. This reaches a real server: be careful with POST, PUT, PATCH and DELETE. The first send to a server this collection has not used asks the user in the app. Values saved by extract here are used by your requests; they never replace a variable that already has a value in the user's own requests. For SSE and WebSocket requests it listens for listenMs and returns the events.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          requestId: { type: "string" },
          environmentId: { type: "string", description: "Default: the environment selected in the app." },
          overrides,
          maxBodyChars,
          listenMs: { type: "integer", minimum: 100, maximum: MAX_LISTEN_MS, description: "SSE and WebSocket only: how long to listen. Default 3000." },
          messages: { type: "array", items: { type: "string" }, description: "WebSocket only: messages to send once connected." },
        },
        required: ["collectionId", "requestId"],
        additionalProperties: false,
      },
    },
    {
      name:"get_mock_server",
      description:"Read whether the local Mock server runs, its address, and the scenarios saved in this collection.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"list_mock_rules",
      description:"List the Mock rules of a collection with the index that set_mock_rule and delete_mock_rule need. Response bodies and condition values are left out.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"start_mock_server",
      description:"Start the local Mock server for a collection with its saved port and upstream. It only listens on this computer.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"}},required:["collectionId"],additionalProperties:false},
    },
    {
      name:"stop_mock_server",
      description:"Stop the local Mock server. Its rules and scenarios stay saved.",
      inputSchema:{type:"object",properties:{},additionalProperties:false},
    },
    {
      name:"select_mock_scenario",
      description:"Switch the running Mock server to a scenario. An empty scenarioId goes back to the default rules. Nothing is saved.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"}},
        required:["collectionId","scenarioId"],additionalProperties:false},
    },
    {
      name:"set_mock_scenario",
      description:"Create a Mock scenario (omit scenarioId) or rename one.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"},name:{type:"string"}},
        required:["collectionId","name"],additionalProperties:false},
    },
    {
      name:"delete_mock_scenario",
      description:"Delete a Mock scenario with the rules that belong to it, and unlink it from Courses. The user is asked in the app every time.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},scenarioId:{type:"string"}},
        required:["collectionId","scenarioId"],additionalProperties:false},
    },
    {
      name:"delete_mock_rule",
      description:"Delete a Mock rule by its index from list_mock_rules. The user is asked in the app every time.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},index:{type:"integer",minimum:0}},
        required:["collectionId","index"],additionalProperties:false},
    },
    {
      name:"set_mock_rule",
      description:"Add a Mock rule (omit index) or replace the one at index. To build a rule from a real response, use create_mock_from_history. Replacing asks the user in the app.",
      inputSchema:{type:"object",properties:{collectionId:{type:"string"},index:{type:"integer",minimum:0},
        rule:RULE_SCHEMA},required:["collectionId","rule"],additionalProperties:false},
    },
    {
      name: "list_network_history",
      description:
        "List recently sent requests, newest first, from the app and from agents. failed keeps only errors and status 400 or higher. Use get_network_entry for one entry in full.",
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
          failed: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "get_network_entry",
      description:
        "Read one recorded request and response by id: what was really sent, the response, timing and script logs. Auth, cookies, API keys, tokens and environment values are hidden.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
    },
    ...workspaceToolDefinitions(),
    ...historyToolDefinitions(),
    ...concurrentToolDefinitions({ overrides, maxBodyChars }),
    ...openApiToolDefinitions(),
  ]);
}

// Nothing is sent when nobody can be asked (destinations.cjs has the real one).
const closedDoor = {
  agent: async () => { throw Error("This needs the user's approval in the Free Rider app, which is not available."); },
  known: () => false, trusted: () => false, remember() {}, touch() {},
};

function createMcpServer(options) {
  const {
    name = "free-rider",
    version = "0.0.0",
    loadWorkspace,
    runSavedRequest,
    loadNetworkHistory,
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
    approve: askUser,
    activity,
    capturedValues = () => [],
    oauthSecrets = () => [], // Tokens of OAuth logins.
    oauthStatus = async () => null,
    cookies = async () => [],
    door = closedDoor,
    listen,
    concurrent = null,
    git = { status: async () => null },
  } = options;
  if (typeof loadWorkspace !== "function") throw Error("loadWorkspace is required.");
  if (typeof runSavedRequest !== "function") throw Error("runSavedRequest is required.");
  if (typeof loadNetworkHistory !== "function") throw Error("loadNetworkHistory is required.");

  // One entry per tool call: who called, what was read, and what must stay hidden.
  const calls = new AsyncLocalStorage();
  const created = createOwn(() => calls.getStore());
  // Everything that was secret at any time since the app started stays hidden,
  // also after a key was replaced. OAuth tokens change every few minutes, so only
  // those the login still knows are looked for: no record holds one (runner/send.cjs).
  const secrets = new Map();
  let tokens = new Map();
  const isKnown = (value) => secrets.has(value) || tokens.has(value);
  let masker = createMasker([]);
  // Values an AI tool made up itself. It could guess at a secret that way, and see
  // from what gets hidden whether it was right (masker.cjs), so they are marked.
  // A guess can also come back from a server or a Mock rule: `written` keeps what
  // AI tools sent lately and the collections they saved.
  const typed = new Set(), written = { sent: [], saved: new Map() };
  const MOST_SENT = 20, MOST_WRITTEN = 20 * 1024 * 1024;
  const typedBy = (collections) => {
    for (const { value } of workspaceSecrets({ collections })) if (!isKnown(value)) typed.add(value);
  };
  let line = Promise.resolve();
  let round = 0;

  const serverInfo = { name, version };
  const definitions = toolDefinitions();
  const capabilities = { tools: {}, prompts: {}, resources: {} };
  const instructions =
    "Free Rider is an API client. These tools work on its saved workspace: collections, requests, environments, Courses (ordered runs, called a Ride), Mock rules, OpenAPI specs and the history of sent requests. " +
    "Start with list_collections; every other id comes from the list tools. " +
    "Find why a request failed: get_request (usedVariables), get_last_response, then send_request with overrides to try a fix without saving, and set_request to keep it. " +
    "Check whether a request is processed twice when it arrives at the same moment, or slows down under several at once: send_concurrent. " +
    "Run several requests in order: set extract with set_request, then set_course and ride_course. " +
    "Build a collection from code or a document: set_collection, review_openapi with document, apply_openapi_review with selectedIds [\"*\"]. " +
    "Secrets are never returned. [REDACTED] and {{NAME}} stand for hidden values; write {{NAME}} to use one. " +
    "Some actions ask the user in the app: replacing their content or a variable's value, and every time deleting, committing, changing scripts, changing where their requests go, opening an OAuth login in their browser, sending one request many times at once or sending to a server this collection has not used. If a tool says approval is needed, tell the user and wait. " +
    "Changes need a saved workspace: if there are unsaved edits, ask the user to press Save all. " +
    "The prompts diagnose_request, build_ride and collection_from_code describe whole jobs, and the resource free-rider://guide explains variables, scripts and Mock rules.";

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
    const state = value && Array.isArray(value.collections) ? value : { collections: [] };
    const call = calls.getStore();
    if (call) call.loaded = JSON.stringify(state);
    return state;
  }

  function assertSaved() {
    if (typeof hasUnsavedChanges === "function" && hasUnsavedChanges())
      throw Error("Save the Free Rider workspace first: the app has unsaved changes, so nothing was changed. Ask the user to press Save all, then try again.");
  }

  // Every write of the workspace goes through here, and so does every question
  // about one. `question` is what the tool itself wants to ask, or null. What the
  // change does to the person's own requests is worked out from the change
  // (effects.cjs), and is asked in the same question.
  async function save(state, question = null) {
    if (typeof saveWorkspace !== "function") throw Error("Saving is unavailable.");
    assertSaved();
    const call = calls.getStore(), before = JSON.parse(call.loaded);
    const effects = effectsOf(before, state, created);
    const asked = withEffects(question || {}, effects, { trusted: door.trusted, mask: call.mask });
    if (asked) await approve(asked);
    const changes = changesOf(before, state);
    if (!changes) return;
    assertSaved();
    for (const { id } of changes.collections) {
      const old = before.collections.find((item) => item.id === id);
      door.touch(old || { id }, before);
    }
    for (const { collection, moves } of effects) for (const { after } of moves) if (after && after !== UNCLEAR) door.remember(collection.id, after);
    typedBy(state.collections.filter((item) => changes.collections.some(({ id }) => id === item.id)));
    try {
      await saveWorkspace(state, changes);
    } catch (error) {
      if (error.changedMeanwhile) throw Error("The workspace changed in the app in the meantime, so nothing was saved. Read it again and retry.");
      throw error;
    }
    created.saved(before, state, new Set(changes.collections.map(({ id }) => id)));
    call.made = null;
    for (const { id, after } of changes.collections) written.saved.set(id, after || "");
    call.undo = activity ? changes : null;
    call.loaded = JSON.stringify(state);
    if (typeof reloadWorkspace === "function") await reloadWorkspace();
  }

  async function approve(question) {
    const call = calls.getStore();
    if (typeof askUser !== "function") throw Error("This needs the user's approval in the Free Rider app, which is not available.");
    try {
      call.approval = await askUser({ ...question, since: call.since, client: call.client });
    } catch (error) {
      call.approval = error.approval || "refused";
      throw error;
    }
  }

  async function refreshMask() {
    const found = workspaceSecrets(await loadWorkspace(), { captured: capturedValues(), cookies: await cookies(), tokens: oauthSecrets() });
    const fresh = found.filter(({ value }) => !isKnown(value)), before = tokens;
    for (const { value, label, kind } of found) if (kind !== "token" && !secrets.has(value)) secrets.set(value, label);
    tokens = new Map(found.filter(({ kind, value }) => kind === "token" && !secrets.has(value)).map(({ value, label }) => [value, label]));
    if (fresh.length || tokens.size !== before.size) {
      const back = fresh.filter(({ kind, value }) => ["captured", "cookie", "token"].includes(kind) && !typed.has(value)).map(({ value }) => value);
      if (back.length) for (const value of valuesIn(back, [...written.sent, ...written.saved.values()])) typed.add(value);
      masker = createMasker([...secrets, ...tokens].map(([value, label]) => ({ value, label, typed: typed.has(value) })));
      masker.isTyped = (value) => typed.has(value);
    }
    calls.getStore().mask = masker;
  }

  function collectionById(state, collectionId) {
    const collection = state.collections.find((item) => item.id === collectionId);
    if (!collection) throw Error(`Collection not found: ${collectionId}. Use list_collections.`);
    const call = calls.getStore();
    if (call) call.target ||= collection.title || "";
    return collection;
  }

  function requestById(collection, requestId) {
    const request = (collection.requests || []).find((item) => item.id === requestId);
    if (!request) throw Error(`Request not found: ${requestId}. Use list_requests.`);
    const call = calls.getStore();
    if (call) call.target = request.name || request.url || "";
    return request;
  }

  function environmentFor(state, collection, environmentId) {
    const list = collection.environments || [];
    if (environmentId !== undefined) {
      const found = list.find((item) => item.id === environmentId);
      if (!found) throw Error(`Environment not found: ${environmentId}. Use list_environments.`);
      return found;
    }
    return list.find((item) => item.id === state.selectedEnvironments?.[collection.id]) ||
      list.find((item) => item.id === collection.defaultEnvironment) || list[0];
  }
  const capturedFor = (collection, environment) => capturedValues()
    .filter((item) => item.scope === `${collection.id}:${environment?.id}`).map((item) => item.name);

  // The check on where a request goes, for the request of this tool call.
  const checkFor = (collection, request) => async (sent) => {
    await refreshMask(); // An OAuth token may have come in just before this.
    const { mask } = calls.getStore();
    const headers = Object.entries(redactHeaders(mask(sent.headers || {}))).map(([key, value]) => `${key}: ${value}`);
    const body = typeof sent.body === "string" ? sent.body : sent.body ? JSON.stringify(sent.body) : "";
    written.sent.push([sent.url, JSON.stringify(sent.headers || {}), body].join("\n").slice(0, MOST_WRITTEN));
    while (written.sent.length > MOST_SENT || (written.sent.length > 1 && written.sent.reduce((sum, { length }) => sum + length, 0) > MOST_WRITTEN)) written.sent.shift();
    return door.agent({
      ...sent, collection, name: request.name || request.url, approve,
      detail: [`${sent.method || ""} ${redactUrl(mask(sent.url))}`.trim(), ...headers, ...(body ? ["", longText(redactText(mask(mask.cut(body, 4000))))] : [])].join("\n"),
    });
  };
  // The login window of an OAuth server belongs to the person, so it is asked about every time.
  const loginFor = (collection, request) => ({ address }) => approve({
    kind: "login", title: tr("브라우저에서 로그인을 시작할까요?"), address,
    lines: [
      tr("허용하면 기본 브라우저에 로그인 화면이 열려요. 받은 토큰은 AI 도구에 보여 주지 않아요."),
      tr`컬렉션: ${short(collection.title)}`, tr`요청: ${short(request.name || request.url)}`,
    ],
  });
  // Sends one request the way the app does.
  const send = (collection, request, environmentId, change) => runSavedRequest(
    { collectionId: collection.id, requestId: request.id, environmentId },
    { request: change, beforeSend: checkFor(collection, change || request), login: loginFor(collection, change || request) },
  );

  async function syncMock(state, collection) {
    if (typeof mockState !== "function" || typeof mockUpdate !== "function") return;
    const status = await mockState();
    if (!status.enabled || status.collectionId !== collection.id) return;
    // The change is saved either way; a running Ride keeps its Mock rules.
    try { await mockUpdate(mockConfigForWorkspace(state, collection)); } catch {}
  }
  async function saveMock(state, collection, question = null) {
    const config = mockConfigForWorkspace(state, collection);
    requireConfig(config);
    const status = typeof mockState === "function" ? await mockState() : { enabled: false };
    const running = status.enabled && status.collectionId === collection.id;
    if (running && status.scenarioLocked)
      throw Error("Cannot edit Mock rules or profiles during a scenario-bound Course.");
    await save(state, question);
    if (running && typeof mockUpdate === "function") await mockUpdate(config);
  }

  const changes = (before, after, fields) => changeText(before, after, fields, calls.getStore().mask);
  const shared = { workspace, collectionById, requestById, save, assertSaved, approve, created, changeText: changes, mask: (value) => calls.getStore().mask(value) };
  const workspaceTools = createWorkspaceTools({
    ...shared, capturedValues, syncMock, target: (name) => { calls.getStore().target = name; },
  });
  const historyTools = createHistoryTools({
    ...shared, history: loadNetworkHistory, mask: () => calls.getStore().mask, saveMock, git,
  });
  const overridden = (request, overrides) => {
    const patch = requestPatch(cloneObject(overrides, "overrides"));
    const change = applyRequestPatch(request, restoreSettings(patch, request));
    typedBy([{ requests: [change] }]);
    return change;
  };
  const concurrentTools = createConcurrentTools({
    ...shared, mask: () => calls.getStore().mask, concurrent, environmentFor, changed: overridden, door, checkFor, refreshMask,
    typed: (values) => { for (const value of values) if (value && !isKnown(value)) typed.add(value); }, loginFor,
  });
  const openApiReview = createOpenApiReviewTools({
    ...options, loadWorkspace: workspace, saveWorkspace: save, reloadWorkspace: async () => {}, approve, created, assertSaved, door, changeText: changes,
    // Reading a spec from its address is sending a request, so the same door.
    ...(typeof options.loadGeneratedSpec === "function"
      ? { loadGeneratedSpec: (args) => options.loadGeneratedSpec({ ...args, approve }) } : {}),
  });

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
      const search = String(args.search || "").trim().toLowerCase();
      return calls.getStore().mask((collection.requests || []).map((request) => ({
        id: request.id,
        name: request.name,
        group: request.group || "",
        ...(isHttpRequest(request) ? {} : { type: request.type }),
        method: request.method,
        url: redactUrl(request.url),
      }))).filter((request) => !search || [request.name, request.group, request.method, request.url]
        .some((value) => String(value || "").toLowerCase().includes(search)));
    }

    if (name === "get_request") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      const request = requestById(collection, requiredString(args, "requestId"));
      const environment = environmentFor(state, collection);
      const { baseline, ...shown } = redactSettings(request);
      const oauth = await oauthStatus(request, environment, collection);
      return {
        ...shown,
        // Without its own setting a request inherits, except one whose spec asks
        // for auth: the app sends {{token}} with it.
        authConfig: shown.authConfig || (request.auth === true ? { type: "bearer", token: "{{token}}" } : { type: "inherit" }),
        environment: environment?.name || "",
        ...(oauth ? { oauthToken: { state: oauth.state, ...(oauth.expiresAt ? { expiresAt: new Date(oauth.expiresAt).toISOString() } : {}), ...(oauth.problem ? { problem: oauth.problem } : {}) } } : {}),
        usedVariables: usedVariables(collection, request, environment, capturedFor(collection, environment)),
      };
    }

    if (name === "set_request") {
      assertSaved();
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      let next, question = null;
      if (args.requestId === undefined) {
        const patch = restoreSettings(requestPatch(args, { allowEmpty: true }));
        next = applyRequestPatch(newRequest(patch.group || "", patch.type), patch);
        collection.requests = Array.isArray(collection.requests) ? collection.requests : [];
        collection.requests.push(next);
        created.add("request", collection, next);
        calls.getStore().target = next.name;
      } else {
        const requestId = requiredString(args, "requestId");
        const index = (collection.requests || []).findIndex((item) => item.id === requestId);
        if (index < 0)
          throw Error(`Request not found: ${requestId}. Omit requestId to create a new request.`);
        const saved = requestById(collection, requestId);
        next = applyRequestPatch(saved, restoreSettings(requestPatch(args), saved));
        const replaced = replacedFields(saved, next);
        if (replaced.length && !created.has("request", collection, saved))
          question = {
            kind: "request",
            title: tr`${short(saved.name || saved.url)} 요청을 바꿀까요?`,
            lines: [tr`컬렉션: ${short(collection.title)}`, tr`바뀌는 항목: ${replaced.join(", ")}`],
            detail: changes(saved, next, replaced),
          };
        collection.requests[index] = next;
      }
      await save(state, question);
      const { baseline, ...shown } = redactSettings(next);
      return shown;
    }

    if (name === "get_collection_interceptors") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      const saved = interceptorsFor(state, collection);
      return { ...saved, before: redactScript(saved.before), after: redactScript(saved.after) };
    }

    if (name === "set_collection_interceptors") {
      assertSaved();
      const state = await workspace();
      const collectionId = requiredString(args, "collectionId");
      const collection = collectionById(state, collectionId);
      const saved = interceptorsFor(state, collection);
      const patch = interceptorPatch(args);
      for (const part of ["before", "after"]) {
        if (patch[part] === undefined) continue;
        if (patch[part] === redactScript(saved[part])) patch[part] = saved[part];
        else if (patch[part].includes(REDACTED))
          throw Error(`${part} contains ${REDACTED}, which hides a credential in the saved code. Use ctx.env.get("NAME") instead.`);
      }
      const next = { ...saved, ...patch };
      const changed = ["before", "after"].filter((part) => next[part] !== saved[part]);
      const starts = next.enabled && !saved.enabled && (next.before.trim() || next.after.trim());
      let question = null;
      if (changed.length || starts)
        question = {
          kind: "script",
          title: tr`${short(collection.title)} 컬렉션의 스크립트를 바꿀까요?`,
          lines: [
            next.enabled ? tr("저장하면 이 컬렉션의 요청마다 실행돼요.") : tr("지금은 꺼 둔 채로 저장해요."),
            tr("스크립트는 환경 값을 읽을 수 있어요. 코드를 확인해요."),
          ],
          // The person has to see all of the code, so it is never cut here.
          detail: (changed.length ? changed : ["before", "after"])
            .map((part) => [`// ${part}${saved[part].trim() ? ` · ${tr("바꾼 뒤")}` : ""}`, calls.getStore().mask(next[part]) || tr("(없음)"),
              ...(changed.length && saved[part].trim() ? ["", `// ${part} · ${tr("지금")}`, redactScript(saved[part])] : [])].join("\n")).join("\n\n"),
        };
      collection.interceptors = { ...collection.interceptors, ...next };
      await save(state, question);
      return { ...next, before: redactScript(next.before), after: redactScript(next.after) };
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
        useMockProxy: course.useMockProxy === true,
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
      assertSaved();
      const state = await workspace();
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
          throw Error(`HTTP request not found: ${requestId}. Use list_requests; SSE and WebSocket requests cannot be in a Course.`);
        return requestId;
      });

      const courses = materializeCourses(collection);
      const courseId =
        args.courseId === undefined ? "" : requiredString(args, "courseId");
      let course = courseId
        ? courses.find((item) => item.id === courseId)
        : null;
      if (courseId && !course) throw Error(`Course not found: ${courseId}. Use list_courses.`);
      const before = course ? structuredClone(course) : null;
      const mine = !!course && created.has("course", collection, course);

      if (!course) {
        course = {
          id: randomUUID(),
          name: `Course ${courses.length + 1}`,
          steps: [],
          stopOnFailure: true,
        };
        courses.push(course);
        created.add("course", collection, course);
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
      if (args.useMockProxy !== undefined) {
        if (typeof args.useMockProxy !== "boolean") throw Error("useMockProxy must be a boolean.");
        course.useMockProxy = args.useMockProxy;
      }
      course.steps = requestIds.map((requestId) => ({
        id: randomUUID(),
        requestId,
      }));
      collection.activeRideId = course.id;
      calls.getStore().target = course.name;
      let question = null;
      const oldSteps = (before?.steps || []).map((step) => step.requestId ?? step);
      if (oldSteps.length && !mine && JSON.stringify(oldSteps) !== JSON.stringify(requestIds)) {
        const names = (ids) => ids.map((id, index) => `${index + 1}. ${short(httpRequests.get(id)?.name || id)}`).join("\n");
        question = {
          kind: "course",
          title: tr`${short(before.name || course.name)} 코스의 순서를 바꿀까요?`,
          lines: [tr`컬렉션: ${short(collection.title)}`],
          detail: `- ${tr("지금")}\n${names(oldSteps)}\n\n+ ${tr("바꾼 뒤")}\n${names(requestIds)}`,
        };
      }

      await save(state, question);
      return courseView(collection, course);
    }

    if (name === "delete_course") {
      assertSaved();
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      const courseId = requiredString(args, "courseId");
      const courses = materializeCourses(collection);
      const index = courses.findIndex((item) => item.id === courseId);
      if (index < 0) throw Error(`Course not found: ${courseId}. Use list_courses.`);
      calls.getStore().target = courses[index].name;
      const question = {
        kind: "delete",
        title: tr`${short(courses[index].name)} 코스를 지울까요?`,
        lines: [tr`컬렉션: ${short(collection.title)}`, tr("안에 있는 요청은 그대로 남아요.")],
      };
      courses.splice(index, 1);
      if (collection.activeRideId === courseId)
        collection.activeRideId = courses[0]?.id;

      await save(state, question);
      return { deleted: true, courseId, remaining: courses.length };
    }

    if (name === "send_request") {
      const state = await workspace();
      const collection = collectionById(state, requiredString(args, "collectionId"));
      const request = requestById(collection, requiredString(args, "requestId"));
      const environmentId =
        args.environmentId === undefined ? undefined : requiredString(args, "environmentId");
      environmentFor(state, collection, environmentId);
      const limit = bodyLimit(args);
      const change = args.overrides === undefined ? undefined : overridden(request, args.overrides);
      if (!isHttpRequest(change || request)) {
        if (typeof listen !== "function") throw Error("SSE and WebSocket requests are unavailable.");
        const listenMs = args.listenMs ?? 3000;
        if (!Number.isInteger(listenMs) || listenMs < 100 || listenMs > MAX_LISTEN_MS)
          throw Error(`listenMs must be an integer from 100 to ${MAX_LISTEN_MS}.`);
        const messages = args.messages ?? [];
        if (!Array.isArray(messages) || messages.some((item) => typeof item !== "string"))
          throw Error("messages must be an array of strings.");
        const result = await listen({
          state, collection, request: change || request, environment: environmentFor(state, collection, environmentId),
          beforeSend: checkFor(collection, change || request), login: loginFor(collection, change || request), listenMs, messages,
        });
        await refreshMask();
        return redactEvents(result, calls.getStore().mask, limit);
      }
      const result = await send(collection, request, environmentId, change);
      await refreshMask();
      return {
        ...sentView(result, change || request, calls.getStore().mask, limit),
        ...(change ? { note: "Sent with overrides. The saved request did not change; use set_request to keep them." } : {}),
      };
    }

    if (name === "ride_course") {
      const state = await workspace();
      const collectionId = requiredString(args, "collectionId");
      const collection = collectionById(state, collectionId);
      const courseId = requiredString(args, "courseId");
      const course = courseList(collection).find((item) => item.id === courseId);
      if (!course) throw Error(`Course not found: ${courseId}. Use list_courses.`);
      if (!course.steps.length) throw Error("This Course has no steps. Add some with set_course.");
      calls.getStore().target = course.name;

      const environmentId =
        args.environmentId === undefined ? undefined : requiredString(args, "environmentId");
      const environment = environmentFor(state, collection, environmentId);
      const limit = bodyLimit(args, STEP_BODY);
      const steps = [];
      let failed = 0;
      let scenarioLease=null, mockUrl="", upstream="";
      if(course.mockScenarioId||course.useMockProxy){
        if(typeof mockState!=="function")throw Error("Mock server bridge is unavailable.");
        const mock=await mockState();
        if(!mock.enabled||mock.collectionId!==collectionId)
          throw Error("Start the Mock server for this collection (start_mock_server) before riding this Course.");
        mockUrl=mock.url||"";
        if(mockUrl)upstream=resolveRideUpstream(mockUpstreamSetting(state,collection),environment);
      }
      // The app sends these Courses through the Mock server, so do the same here.
      const routed=request=>mockUrl && !String(request.url||"").startsWith(mockUrl)
        ? routeRideThroughMockProxy(request,{url:mockUrl,upstream}):undefined;
      if(course.mockScenarioId){
        if(typeof mockAcquireScenario!=="function"||typeof mockReleaseScenario!=="function")
          throw Error("Mock scenario lease bridge is unavailable.");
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
          await refreshMask(); // A step may have captured a token.
          result = await send(collection, request, environmentId, routed(request));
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
        await refreshMask();
        const seen = result ? sentView(result, request, calls.getStore().mask, limit) : {};

        steps.push({
          stepId: step.id,
          requestId: request.id,
          name: request.name || "",
          method: request.method || "",
          url: seen.request?.url || redactUrl(request.url),
          status: result?.status || 0,
          statusText: result?.statusText || "",
          elapsed: result?.elapsed || 0,
          error: redactText(error || result?.error || ""),
          scriptError: seen.scriptError || "",
          passed: !stepFailed,
          ...(result ? {
            entryId: result.entryId || "",
            savedVariables: result.variables || [],
            ...(seen.logs?.length ? { logs: seen.logs } : {}),
            ...(seen.specCheck ? { specCheck: seen.specCheck } : {}),
            ...(seen.body === undefined ? {} : { body: seen.body }),
            ...(seen.bodyCut ? { bodyCut: seen.bodyCut.replace("get_last_response and bodyOffset", "get_last_response (requestId) and bodyOffset") } : {}),
          } : {}),
        });

        if (stepFailed && course.stopOnFailure !== false) break;
      }
      }finally{
        if(scenarioLease)await mockReleaseScenario(scenarioLease.token);
        calls.getStore().target = course.name;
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
        assertSaved();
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
      if(status.enabled&&status.collectionId===collectionId&&status.scenarioLocked)
        throw Error("Cannot edit Mock rules or profiles during a scenario-bound Course.");
      assertSaved();
      col.mock ||= {rules:[],scenarios:[]};
      col.mock.rules ||= [];
      col.mock.scenarios ||= [];
      let result, question=null;
      if(name==="delete_mock_scenario"){
        const id=requiredString(args,"scenarioId");
        const index=col.mock.scenarios.findIndex(x=>x.id===id);
        if(index<0)throw Error("Mock scenario not found: "+id);
        const scoped=col.mock.rules.filter(x=>x.scenarioId===id).length;
        question={kind:"delete",title:tr`${short(col.mock.scenarios[index].name)} Mock 시나리오를 지울까요?`,
          lines:[tr`컬렉션: ${short(col.title)}`,tr`이 시나리오의 규칙 ${scoped}개도 함께 지워요.`]};
        const [removed]=col.mock.scenarios.splice(index,1);
        col.mock.rules=col.mock.rules.filter(x=>x.scenarioId!==id);
        for(const course of col.rides||[])
          if(course.mockScenarioId===id)course.mockScenarioId="";
        result={deleted:true,scenarioId:removed.id};
      }else if(name==="delete_mock_rule"){
        const index=args.index;
        if(!Number.isInteger(index)||index<0||index>=col.mock.rules.length)
          throw Error("Invalid Mock rule index. Use list_mock_rules.");
        const target=col.mock.rules[index];
        question={kind:"delete",title:tr`${target.method} ${short(target.path)} Mock 규칙을 지울까요?`,
          lines:[tr`컬렉션: ${short(col.title)}`],detail:showRule(target)};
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
          throw Error("Invalid Mock rule index. Use list_mock_rules, or omit index to add a rule.");
        const rule=structuredClone(args.rule);
        if(typeof rule.method==="string")rule.method=rule.method.toUpperCase();
        requireConfig(mockConfigForWorkspace(state,{...col,mock:{...col.mock,rules:[rule]}}));
        const old=index===undefined?null:col.mock.rules[index];
        const mine=!old||created.has("mock",col,old);
        if(!mine)
          question={kind:"mock",title:tr`${old.method} ${short(old.path)} Mock 규칙을 바꿀까요?`,
            lines:[tr`컬렉션: ${short(col.title)}`],detail:changes({rule:old},{rule})};
        // A copy of a rule the person already has does not make that one the agent's.
        if(mine&&!col.mock.rules.some((item,at)=>at!==index&&ruleContent(item)===ruleContent(rule)))created.add("mock",col,rule);
        if(index===undefined)col.mock.rules.push(rule);
        else col.mock.rules[index]=rule;
        result={index:index??col.mock.rules.length-1,method:rule.method,path:rule.path,scenarioId:rule.scenarioId||""};
      }
      await saveMock(state,col,question);
      return result;
    }

    if (name === "list_network_history")
      return historyEntries(await loadNetworkHistory(), args, calls.getStore().mask);

    if (name === "get_network_entry") {
      const id = requiredString(args, "id");
      const entries = await loadNetworkHistory();
      const entry = entries.find((item) => item.id === id);
      if (!entry) throw Error(`Network entry not found: ${id}. Use list_network_history.`);
      const safe = redactNetworkEntry(entry, calls.getStore().mask);
      calls.getStore().target = safe.name || "";
      return safe;
    }

    for (const group of [workspaceTools, historyTools, concurrentTools, openApiReview])
      if (group.has(name)) return group.call(name, args);

    throw Error(`Unknown tool: ${name}`);
  }

  // Runs one tool call: changes and sends one after another, everything that
  // leaves is masked, and the app hears what happened.
  function runTool(name, args, context) {
    const known = definitions.find((tool) => tool.name === name);
    if (!known) throw Error(`Unknown tool: ${name}`);
    const unknown = Object.keys(args).filter((key) => !Object.hasOwn(known.inputSchema.properties, key));
    const call = { since: Date.now(), client: context.client || "", target: "", approval: "" };
    const started = round;
    const run = () => calls.run(call, async () => {
      try {
        if (started !== round) throw Error("MCP was turned off in Free Rider.");
        await refreshMask();
        if (call.mask.tooMuch) call.mask(""); // Says so before anything is done.
        if (unknown.length)
          throw Error(`Unknown argument: ${unknown.join(", ")}. ${name} takes ${Object.keys(known.inputSchema.properties).join(", ") || "no arguments"}.`);
        const value = await callTool(name, args);
        if (!readsOnly(name)) await refreshMask();
        activity?.record({ client: call.client, target: short(call.mask(call.target)), approval: call.approval, undo: call.undo, tool: name });
        return call.mask(value);
      } catch (error) {
        await refreshMask().catch(() => {});
        const text = redactText(error?.message || String(error));
        // Without the list of secrets nothing can be hidden, so say nothing.
        const message = !call.mask ? "Free Rider could not read its workspace." : call.mask.tooMuch ? TOO_MUCH_SECRET : call.mask(text);
        activity?.record({ client: call.client, target: short(call.mask && !call.mask.tooMuch ? call.mask(call.target) : ""), approval: call.approval, tool: name, ok: false, error: message });
        throw Error(message);
      }
    });
    if (readsOnly(name)) return run();
    const result = line.then(run);
    line = result.catch(() => {});
    return result;
  }

  async function resourceList() {
    const state = await workspace();
    return [
      { uri: GUIDE_URI, name: "guide", title: "Free Rider reference", description: "Variables, extract, scripts, Mock rules and approvals.", mimeType: "text/markdown" },
      ...state.collections.map((collection) => ({
        uri: COLLECTION_URI + encodeURIComponent(collection.id),
        name: collection.title || collection.id,
        description: "The collection as the JSON file the app exports, without environment values and secrets.",
        mimeType: "application/json",
      })),
    ];
  }
  async function readResource(uri) {
    if (uri === GUIDE_URI) return { contents: [{ uri, mimeType: "text/markdown", text: GUIDE }] };
    if (!uri.startsWith(COLLECTION_URI)) throw Error(`Resource not found: ${uri}`);
    const id = decodeURIComponent(uri.slice(COLLECTION_URI.length));
    return calls.run({}, async () => {
      await refreshMask();
      const value = exported(collectionById(await workspace(), id)).collection;
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(calls.getStore().mask(value), null, 2) }] };
    });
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
          result: stamp({ tools: definitions }, modern, true),
        };
      }

      const simple = {
        "prompts/list": () => ({ prompts: promptList() }),
        "prompts/get": () => getPrompt(requiredString(message.params, "name"), message.params?.arguments),
        "resources/list": async () => ({ resources: await resourceList() }),
        "resources/templates/list": () => ({ resourceTemplates: [{
          uriTemplate: COLLECTION_URI + "{collectionId}", name: "collection",
          description: "One collection as JSON, without environment values and secrets.", mimeType: "application/json",
        }] }),
        "resources/read": () => readResource(requiredString(message.params, "uri")),
      };
      if (Object.hasOwn(simple, message.method))
        return {
          jsonrpc: "2.0",
          id: message.id,
          result: stamp(await simple[message.method](), modern, message.method !== "prompts/get"),
        };

      if (message.method === "tools/call") {
        const toolName = requiredString(message.params, "name");
        try {
          const value = await runTool(toolName, message.params?.arguments || {}, {
            client: context.client || message.params?._meta?.["io.modelcontextprotocol/clientInfo"]?.name || "",
          });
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

  // Turning MCP off also stops what is still waiting in line.
  return { handle, tools: definitions, cancel: () => { round += 1; } };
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

// "claude-code/2.1 (cli)" -> "claude-code", for the list of recent actions.
const clientName = (header) => String(header || "").split(/[/\s(]/)[0].replace(/[^\w.-]/g, "").slice(0, 40);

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
  const port = options.port ?? DEFAULT_PORT;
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
    const answer = async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const refused = refusal(req.headers);
      if (refused) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify(errorResponse(null, -32600, refused)));
        return;
      }
      if (String(req.url || "/").split("?", 1)[0] !== endpointPath) {
        res.writeHead(404).end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" }).end();
        return;
      }
      if (String(req.headers["content-type"] || "").toLowerCase().split(";")[0].trim() !== "application/json") {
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

      const response = await rpc.handle(message, {
        protocolVersion: validation.protocolVersion,
        client: clientName(req.headers["user-agent"]),
      });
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
    };
    const mine = server = http.createServer((req, res) => {
      // An open connection may still send something after stop().
      if (!mine.listening) return res.writeHead(503, { Connection: "close" }).end();
      return answer(req, res).catch((error) => {
        console.error("MCP request failed", error);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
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
    rpc.cancel?.();
    // Calls that were waiting get their answer, such as "refused", before the end.
    const rest = setTimeout(() => current.closeAllConnections?.(), 300);
    await new Promise((resolve, reject) => current.close((error) => (error ? reject(error) : resolve())));
    clearTimeout(rest);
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
