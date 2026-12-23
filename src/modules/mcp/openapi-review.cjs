const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { DEFAULT_BASE_URL } = require("../../ui/model.js");
const { serverUrl } = require("../sync/server.cjs");
// Loaded when a spec is read: the docs site lists the tools without the app's packages.
const core = () => require("../../core.cjs");
const { short } = require("./approvals.cjs");
const { originOf } = require("./origins.cjs");
const { REDACTED, redactBody, redactUrl, sensitiveField } = require("./redact.cjs");

const DEFAULT_REVIEW_TTL_MS = 10 * 60 * 1000;

function requiredString(args, name) {
  const value = args?.[name];
  if (typeof value !== "string" || !value.trim())
    throw Error(`${name} must be a non-empty string.`);
  return value.trim();
}

function openApiToolDefinitions() {
  return [
    {
      name: "get_openapi_spec",
      description:
        "Load the OpenAPI spec linked to a collection and list its operations. Nothing is saved.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "set_openapi_source",
      description:
        "Link an OpenAPI spec URL to a collection. Requests do not change until apply_openapi_review. Replacing another link asks the user in the app. Without a URL, pass the text to review_openapi instead.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          source: { type: "string" },
        },
        required: ["collectionId", "source"],
        additionalProperties: false,
      },
    },
    {
      name: "unlink_openapi",
      description:
        "Unlink the OpenAPI spec of a collection. Its requests stay. Asks the user in the app.",
      inputSchema: {
        type: "object",
        properties: { collectionId: { type: "string" } },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "review_openapi",
      description:
        "Compare a collection's requests with an OpenAPI spec: the linked one, or the JSON or YAML text in document. Nothing is saved. Returns a reviewId for apply_openapi_review, valid for 10 minutes. Passing a document that describes a server's routes is the quickest way to fill a new collection.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: { type: "string" },
          document: { type: "string", description: "A whole OpenAPI 3 or Swagger 2 document as JSON or YAML text. The link of the collection is not used or changed." },
        },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "apply_openapi_review",
      description:
        "Apply changes from review_openapi. selectedIds [\"*\"] takes all of them. Each conflicting field of a selected change needs a resolution: local keeps the saved value, incoming takes the spec's. Adding requests is not asked; changing or removing the user's requests asks the user in the app. The user can undo a sync on the OpenAPI screen.",
      inputSchema: {
        type: "object",
        properties: {
          reviewId: { type: "string" },
          selectedIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            uniqueItems: true,
            description: 'Change ids from the review, or ["*"] for all.',
          },
          resolutions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                requestId: { type: "string" },
                field: { type: "string" },
                choice: { type: "string", enum: ["local", "incoming"] },
              },
              required: ["requestId", "field", "choice"],
              additionalProperties: false,
            },
          },
        },
        required: ["reviewId", "selectedIds"],
        additionalProperties: false,
      },
    },
  ];
}

function collectionById(state, collectionId) {
  const collection = (state?.collections || []).find((item) => item.id === collectionId);
  if (!collection) throw Error(`Collection not found: ${collectionId}`);
  return collection;
}

function requestSummary(request = {}) {
  return {
    id: request.id || "",
    name: request.name || "",
    method: request.method || "",
    url: redactUrl(request.url),
    group: request.group || "",
  };
}

function openApiConnection(collection = {}) {
  if (collection.sourceFile)
    return { linked: true, sourceType: "file", source: collection.sourceFile };
  if (String(collection.source || "").trim())
    return { linked: true, sourceType: "url", source: redactUrl(String(collection.source).trim()) };
  return { linked: false, sourceType: "none", source: "" };
}

function generatedSpecSummary(collection, generated = {}) {
  const operations = (generated.generated || generated.requests || []).map(requestSummary);
  return {
    collectionId: collection.id,
    ...openApiConnection(collection),
    title: generated.title || collection.title || "",
    baseUrl: generated.baseUrl || "",
    operationCount: operations.length,
    operations,
  };
}

function reviewSummary(review) {
  const summary = { added: 0, updated: 0, removed: 0, conflicts: 0 };
  for (const change of review.changes || []) {
    if (Object.hasOwn(summary, change.type)) summary[change.type] += 1;
    summary.conflicts += (change.fields || []).filter((field) => field.conflict).length;
  }
  return summary;
}

// The path names the field: ["headers", "Authorization"] or ["body"].
function shownValue(value, path) {
  const [kind] = path, name = path.at(-1);
  if (["headers", "query"].includes(kind) && Array.isArray(value))
    return value.map((row) => ({ ...row, value: sensitiveField(name, row.value, kind) && !/^\s*$|\{\{/.test(row.value) ? REDACTED : row.value }));
  return redactBody(value);
}
function serializeChanges(review) {
  return (review.changes || []).map((change) => ({
    id: change.id,
    type: change.type,
    request: requestSummary(change.incoming || change.local),
    fields: (change.fields || []).map((field) => ({
      key: field.key,
      path: field.path,
      before: shownValue(field.before, field.path),
      local: shownValue(field.local, field.path),
      incoming: shownValue(field.incoming, field.path),
      conflict: field.conflict,
    })),
  }));
}

function createOpenApiReviewTools(options = {}) {
  const {
    loadWorkspace,
    loadGeneratedSpec,
    saveWorkspace,
    hasUnsavedChanges = () => false,
    reloadWorkspace = async () => {},
    now = () => Date.now(),
    createReviewId = () => randomUUID(),
    reviewTtlMs = DEFAULT_REVIEW_TTL_MS,
    approve = async () => { throw Error("This needs the user's approval in the Free Rider app, which is not available."); },
    created = { add() {}, has: () => false },
    door = { known: () => true, remember() {} },
    changeText = () => "",
  } = options;
  const reviews = new Map();
  const names = new Set(openApiToolDefinitions().map((tool) => tool.name));

  function requireBridge(name, value) {
    if (typeof value !== "function")
      throw Error(`OpenAPI MCP bridge is unavailable: ${name}.`);
    return value;
  }

  function ensureSavedWorkspace() {
    if (hasUnsavedChanges())
      throw Error(
        "Save the Free Rider workspace before changing OpenAPI settings or applying OpenAPI changes through MCP. Ask the user to press Save all.",
      );
  }

  async function getOpenApiSpec(args) {
    const collectionId = requiredString(args, "collectionId");
    const state = await requireBridge("loadWorkspace", loadWorkspace)();
    const collection = collectionById(state, collectionId);
    if (!openApiConnection(collection).linked)
      return generatedSpecSummary(collection);
    const generated = await requireBridge("loadGeneratedSpec", loadGeneratedSpec)({
      collection: structuredClone(collection),
    });
    return generatedSpecSummary(collection, generated);
  }

  async function setOpenApiSource(args) {
    ensureSavedWorkspace();
    const collectionId = requiredString(args, "collectionId");
    const source = requiredString(args, "source");
    const state = await requireBridge("loadWorkspace", loadWorkspace)();
    ensureSavedWorkspace();
    const collection = collectionById(state, collectionId);
    const candidate = structuredClone(collection);
    candidate.source = source;
    delete candidate.sourceFile;
    // Asked before the new address is read: both are one question.
    const linked = openApiConnection(collection), origin = originOf(source);
    if (linked.linked && String(collection.source || "").trim() !== source.trim()) {
      const fresh = !!origin && !door.known(collectionId, origin);
      await approve({
        kind: fresh ? "address" : "openapi",
        also: ["openapi"],
        title: tr`${short(collection.title)} 컬렉션의 OpenAPI 연결을 바꿀까요?`,
        address: origin,
        lines: [...(fresh ? [tr("이 컬렉션에서 처음 쓰는 주소예요. 허용하면 이 주소는 다시 묻지 않아요.")] : []),
          tr`지금: ${linked.source}`, tr`바꾼 뒤: ${redactUrl(source)}`],
      });
      if (fresh) door.remember(collectionId, origin);
    }
    const generated = await requireBridge("loadGeneratedSpec", loadGeneratedSpec)({
      collection: candidate,
    });

    const nextState = structuredClone(state);
    nextState.collections = nextState.collections.map((item) => {
      if (item.id !== collectionId) return item;
      const next = structuredClone(item);
      next.source = source;
      delete next.sourceFile;
      return next;
    });
    await requireBridge("saveWorkspace", saveWorkspace)(nextState);
    reviews.clear();
    await reloadWorkspace();
    return generatedSpecSummary(candidate, generated);
  }

  async function unlinkOpenApi(args) {
    ensureSavedWorkspace();
    const collectionId = requiredString(args, "collectionId");
    const state = await requireBridge("loadWorkspace", loadWorkspace)();
    ensureSavedWorkspace();
    const collection = collectionById(state, collectionId);
    if (!openApiConnection(collection).linked)
      return generatedSpecSummary(collection);
    const question = {
      kind: "openapi",
      title: tr`${short(collection.title)} 컬렉션의 OpenAPI 연결을 끊을까요?`,
      lines: [tr`지금: ${openApiConnection(collection).source}`, tr("저장한 요청은 그대로 남아요.")],
    };

    const nextState = structuredClone(state);
    nextState.collections = nextState.collections.map((item) => {
      if (item.id !== collectionId) return item;
      const next = structuredClone(item);
      delete next.source;
      delete next.sourceFile;
      return next;
    });
    await requireBridge("saveWorkspace", saveWorkspace)(nextState, question);
    reviews.clear();
    await reloadWorkspace();
    return generatedSpecSummary(collectionById(nextState, collectionId));
  }

  function cleanExpiredReviews() {
    const time = now();
    for (const [id, review] of reviews)
      if (time - review.createdAt > reviewTtlMs) reviews.delete(id);
  }

  function specFromText(document) {
    if (typeof document !== "string" || !document.trim())
      throw Error("document must be the OpenAPI document as JSON or YAML text.");
    if (document.length > 10 * 1024 * 1024) throw Error("document must be 10MB or smaller.");
    const spec = core().parseSpec(document);
    return { generated: core().operations(spec), title: spec.info?.title || "", baseUrl: serverUrl(spec.servers?.[0]) };
  }

  async function reviewOpenApi(args) {
    ensureSavedWorkspace();
    cleanExpiredReviews();
    const collectionId = requiredString(args, "collectionId");
    const state = await requireBridge("loadWorkspace", loadWorkspace)();
    ensureSavedWorkspace();
    const collection = collectionById(state, collectionId);
    const generated = args.document === undefined
      ? await requireBridge("loadGeneratedSpec", loadGeneratedSpec)({
          collection: structuredClone(collection),
        })
      : specFromText(args.document);
    const { preview } = await import("../sync/review.mjs");
    const review = preview(collection.requests || [], generated.generated || []);
    const reviewId = createReviewId();
    reviews.set(reviewId, {
      collectionId,
      createdAt: now(),
      generated: structuredClone(generated),
      review,
    });
    return {
      reviewId,
      expiresInMs: reviewTtlMs,
      collectionId,
      source: args.document === undefined ? openApiConnection(collection).source : "document",
      title: generated.title || collection.title || "",
      baseUrl: generated.baseUrl || "",
      summary: reviewSummary(review),
      changes: serializeChanges(review),
    };
  }

  function selectedIdsFrom(args, review) {
    if (!Array.isArray(args?.selectedIds) || !args.selectedIds.length)
      throw Error("selectedIds must contain at least one request id.");
    if (args.selectedIds.some((id) => typeof id !== "string" || !id.trim()))
      throw Error("selectedIds must contain non-empty request ids.");
    const known = new Set((review.changes || []).map((change) => change.id));
    const ids = [...new Set(args.selectedIds.flatMap((id) => id.trim() === "*" ? [...known] : [id.trim()]))];
    if (!ids.length) throw Error("This review has no changes to apply.");
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) throw Error(`Unknown review change id: ${unknown.join(", ")}`);
    return ids;
  }

  function conflictChoices(args, review, selectedIds) {
    if (args.resolutions !== undefined && !Array.isArray(args.resolutions))
      throw Error("resolutions must be an array.");
    const selected = new Set(selectedIds);
    const changes = new Map((review.changes || []).map((change) => [change.id, change]));
    const choices = {};
    for (const resolution of args.resolutions || []) {
      const requestId = requiredString(resolution, "requestId");
      const field = requiredString(resolution, "field");
      if (!selected.has(requestId))
        throw Error(`Resolution references an unselected request: ${requestId}`);
      if (!new Set(["local", "incoming"]).has(resolution.choice))
        throw Error("resolution choice must be local or incoming.");
      const conflict = (changes.get(requestId)?.fields || []).find(
        (item) => item.key === field && item.conflict,
      );
      if (!conflict)
        throw Error(`Conflict field not found for ${requestId}: ${field}`);
      choices[JSON.stringify([requestId, field])] = resolution.choice;
    }
    return choices;
  }

  async function applyOpenApiReview(args) {
    ensureSavedWorkspace();
    cleanExpiredReviews();
    const reviewId = requiredString(args, "reviewId");
    const stored = reviews.get(reviewId);
    if (!stored)
      throw Error("OpenAPI review not found or expired. Run review_openapi again.");
    const selectedIds = selectedIdsFrom(args, stored.review);
    const choices = conflictChoices(args, stored.review, selectedIds);

    const state = await requireBridge("loadWorkspace", loadWorkspace)();
    ensureSavedWorkspace();
    const collection = collectionById(state, stored.collectionId);
    const { applyReview, syncSummary } = await import("../sync/review.mjs");
    const requests = applyReview(collection.requests || [], stored.review, selectedIds, choices);
    const selected = new Set(selectedIds);
    const counts = { added: 0, updated: 0, removed: 0 };
    for (const change of stored.review.changes || [])
      if (selected.has(change.id) && Object.hasOwn(counts, change.type))
        counts[change.type] += 1;

    const mine = new Set((collection.requests || []).filter((request) => selected.has(request.id) && created.has("request", collection, request)).map(({ id }) => id));
    const touched = (type) => (stored.review.changes || []).filter((change) => selected.has(change.id) &&
      change.type === type && (type === "removed" || !mine.has(change.id)));
    const label = (request) => `${request.method || ""} ${short(request.name || redactUrl(request.url), 120)}`;
    const updated = (change) => {
      const next = requests.find((request) => request.id === change.id);
      const fields = [...new Set((change.fields || []).map((field) => field.path[0]))]
        .filter((name) => JSON.stringify(change.local?.[name]) !== JSON.stringify(next?.[name]));
      return `~ ${label(change.local)}${next && fields.length ? "\n" + changeText(change.local, next, fields) : ""}`;
    };
    const question = !touched("removed").length && !touched("updated").length ? null : {
        kind: touched("removed").length ? "delete" : "openapi",
        title: tr`${short(collection.title)} 컬렉션에 명세 변경을 반영할까요?`,
        lines: [tr`추가 ${counts.added}개, 수정 ${counts.updated}개, 삭제 ${counts.removed}개`,
          tr("OpenAPI 화면에서 되돌릴 수 있어요.")],
        detail: [touched("removed").length ? `- ${tr("삭제")}\n${touched("removed").map(({ local }) => label(local)).join("\n")}` : "",
          touched("updated").length ? `${tr("수정")}\n${touched("updated").map(updated).join("\n\n")}` : ""].filter(Boolean).join("\n\n"),
      };

    const next = structuredClone(collection);
    next.syncUndo = {
      requests: structuredClone(collection.requests || []),
      runPlan: structuredClone(collection.runPlan || []),
      title: collection.title,
      lastSync: collection.lastSync || "",
    };
    if (Array.isArray(collection.rides)) {
      next.syncUndo.rides = structuredClone(collection.rides);
      next.syncUndo.activeRideId = collection.activeRideId;
    }
    if (Array.isArray(collection.runPlan)) next.syncUndo.stopOnFailure = !!collection.stopOnFailure;
    next.requests = requests;
    // A step whose request is gone would only fail.
    for (const ride of next.rides || [])
      ride.steps = (ride.steps || []).filter((step) =>
        requests.some((request) => request.id === (step.requestId ?? step)));
    // A collection an agent just named keeps that name.
    if (!(collection.requests || []).length && stored.generated.title && !created.has("collection", collection, collection))
      next.title = stored.generated.title;
    if (next.runPlan)
      next.runPlan = next.runPlan.filter((item) =>
        next.requests.some((request) => request.id === item.id),
      );
    next.lastSync = syncSummary(new Date(now()), counts);

    const nextState = structuredClone(state);
    nextState.collections = nextState.collections.map((item) =>
      item.id === collection.id ? next : item,
    );
    for (const change of stored.review.changes || [])
      if (selected.has(change.id) && change.type === "added") created.add("request", next, { id: change.id });
    await requireBridge("saveWorkspace", saveWorkspace)(nextState, question);
    reviews.delete(reviewId);
    await reloadWorkspace();

    const selectedEnvironmentId =
      nextState.selectedEnvironments?.[next.id] || next.defaultEnvironment;
    const environment =
      (next.environments || []).find((item) => item.id === selectedEnvironmentId) ||
      next.environments?.[0];
    // A new collection starts with a placeholder address nobody typed.
    const baseUrl = String(environment?.values?.baseUrl || "").trim();
    const needsBaseUrl = !!stored.generated.baseUrl && stored.generated.baseUrl !== baseUrl &&
      (!baseUrl || baseUrl === DEFAULT_BASE_URL);

    return {
      collectionId: next.id,
      applied: counts,
      selectedIds,
      requests: next.requests.filter((request) => selected.has(request.id)).slice(0, 200).map(requestSummary),
      lastSync: next.lastSync,
      ...(needsBaseUrl ? { suggestedBaseUrl: stored.generated.baseUrl } : {}),
    };
  }

  async function call(name, args = {}) {
    if (name === "get_openapi_spec") return getOpenApiSpec(args);
    if (name === "set_openapi_source") return setOpenApiSource(args);
    if (name === "unlink_openapi") return unlinkOpenApi(args);
    if (name === "review_openapi") return reviewOpenApi(args);
    if (name === "apply_openapi_review") return applyOpenApiReview(args);
    throw Error(`Unknown OpenAPI MCP tool: ${name}`);
  }

  return {
    has: (name) => names.has(name),
    call,
  };
}

module.exports = {
  DEFAULT_REVIEW_TTL_MS,
  openApiToolDefinitions,
  createOpenApiReviewTools,
};
