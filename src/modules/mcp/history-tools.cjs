"use strict";

const { tr } = require("../../i18n.mjs");
const { captureCandidate } = require("../mock/capture.cjs");
const { applyCapturedRule, prepareCapturedRule } = require("../../ui/mock-capture.mjs");
const { short } = require("./approvals.cjs");
const { isOldRecord, redactDiff, redactNetworkEntry } = require("./redact.cjs");
const { DEFAULT_BODY, MAX_BODY, bodyLimit, checkResponse, readable } = require("./responses.cjs");

const id = { type: "string" };
const maxBodyChars = { type: "integer", minimum: 0, maximum: MAX_BODY, description: `How much of the body to return. Default ${DEFAULT_BODY}.` };
const COMMIT_DETAIL = 40000;

function historyToolDefinitions() {
  return [
    {
      name: "get_last_response",
      description: "Read the latest recorded response of a saved request without sending it again: status, headers, body, script logs, script error, and whether it matches the OpenAPI spec. Works for requests sent from the app too. Secrets are hidden.",
      inputSchema: {
        type: "object",
        properties: { collectionId: id, requestId: id, maxBodyChars, bodyOffset: { type: "integer", minimum: 0, description: "Start of the body part to return, for reading a long body in pieces." } },
        required: ["collectionId", "requestId"], additionalProperties: false,
      },
    },
    {
      name: "check_responses",
      description: "Check the latest recorded responses against the OpenAPI spec and list what differs. Checks every request in the collection, or one with requestId. Sends nothing; requests without a recorded response are listed as not checked.",
      inputSchema: { type: "object", properties: { collectionId: id, requestId: id }, required: ["collectionId"], additionalProperties: false },
    },
    {
      name: "create_mock_from_history",
      description: "Turn a recorded JSON response into a Mock rule for the same endpoint. Get entryId from list_network_history, get_last_response or send_request. Secret fields in the body are replaced. Replacing an existing rule asks the user in the app.",
      inputSchema: { type: "object", properties: { collectionId: id, entryId: id }, required: ["collectionId", "entryId"], additionalProperties: false },
    },
    {
      name: "get_git_status",
      description: "Read the Git repository connected to a collection: branch, changed files and recent collection commits. includeDiff adds the diff of the collection file. Changes made in the app reach that file when the collection is saved to the repository or committed.",
      inputSchema: { type: "object", properties: { collectionId: id, includeDiff: { type: "boolean" } }, required: ["collectionId"], additionalProperties: false },
    },
    {
      name: "commit_collection",
      description: "Write the collection file to its connected Git repository and commit only that file. The user sees the diff and is asked in the app every time. Secrets are left out. Never pushes.",
      inputSchema: { type: "object", properties: { collectionId: id, message: { type: "string", description: "Commit message." } }, required: ["collectionId", "message"], additionalProperties: false },
    },
  ];
}

// Each check has its own limit (schema.cjs). Many MCP clients give up on a call after 60 seconds.
const CHECK_ALL_MS = 20 * 1000;

function createHistoryTools({ workspace, collectionById, requestById, save, assertSaved, approve, created, changeText, history, mask, saveMock, git }) {
  const text = (value, name) => {
    if (typeof value !== "string" || !value.trim()) throw Error(`${name} must be a non-empty string.`);
    return value.trim();
  };
  // The Mock proxy records its own entries without a requestId.
  const latest = (entries, col, request) => entries.find((entry) => entry.collectionId === col.id && entry.requestId === request.id);

  // An older record does not say what is secret in it, so not even its shape is told.
  const recordCheck = (request, entry, safe) => isOldRecord(entry) && Object.keys(request.responses || {}).length
    ? { result: "unknown", detail: safe.note } : checkResponse(request, entry.response, safe.response.body);

  const tools = {
    async get_last_response(args) {
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const request = requestById(col, text(args.requestId, "requestId"));
      const limit = bodyLimit(args);
      const offset = args.bodyOffset ?? 0;
      if (!Number.isInteger(offset) || offset < 0) throw Error("bodyOffset must be a non-negative integer.");
      const entry = latest(await history(), col, request);
      if (!entry) throw Error(`No response is recorded for ${request.name || request.id}. Send it with send_request first.`);
      const safe = redactNetworkEntry(entry, mask());
      const response = entry.response || {};
      return {
        entryId: entry.id,
        at: entry.at,
        // The person may have sent it to another environment to compare the two.
        ...(entry.environmentName ? { environment: mask()(entry.environmentName) } : {}),
        request: { method: safe.request.method, url: safe.request.url },
        status: response.status || 0,
        statusText: response.statusText || "",
        elapsed: response.elapsed || 0,
        ...(safe.response.error ? { error: safe.response.error } : {}),
        headers: safe.response.headers,
        ...(safe.note ? { note: safe.note, body: "" } : readable(response, safe.response.body, limit, offset)),
        ...(response.bodyTruncated ? { bodyTruncated: true } : {}),
        logs: safe.logs || [],
        scriptError: safe.scriptError || "",
        specCheck: recordCheck(request, entry, safe),
      };
    },

    async check_responses(args) {
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const requests = args.requestId === undefined
        ? (col.requests || []).filter((request) => !request.type || request.type === "http")
        : [requestById(col, text(args.requestId, "requestId"))];
      const entries = await history();
      const results = [], notChecked = [], until = performance.now() + CHECK_ALL_MS;
      for (const request of requests) {
        const entry = latest(entries, col, request);
        await new Promise(setImmediate); // Large answers take a moment each, and the app has to stay usable.
        const label = { requestId: request.id, name: request.name || "", method: request.method || "" };
        if (!entry) { notChecked.push({ ...label, reason: "no recorded response" }); continue; }
        if (performance.now() > until) {
          notChecked.push({ ...label, reason: "This call ran out of time before this request. Check it on its own with requestId." });
          continue;
        }
        const check = recordCheck(request, entry, redactNetworkEntry({ ...entry, request: {}, logs: [] }, mask()));
        if (["no_spec", "no_response", "unknown"].includes(check.result)) notChecked.push({ ...label, reason: check.detail });
        else results.push({ ...label, entryId: entry.id, ...check });
      }
      return {
        matched: results.filter((item) => item.result === "match").length,
        mismatched: results.filter((item) => item.result === "mismatch").length,
        results: results.sort((a, b) => a.result.localeCompare(b.result) * -1),
        notChecked,
      };
    },

    async create_mock_from_history(args) {
      assertSaved();
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const entry = (await history()).find((item) => item.id === text(args.entryId, "entryId"));
      if (!entry) throw Error(`Network entry not found: ${args.entryId}`);
      if (entry.collectionId && entry.collectionId !== col.id) throw Error("This entry belongs to another collection.");
      if (isOldRecord(entry)) throw Error(`${redactNetworkEntry(entry, mask()).note}`);
      // The rule keeps only what an agent may see of the body.
      const safe = redactNetworkEntry(entry, mask());
      const { rule, overwriting } = prepareCapturedRule(col, captureCandidate({ ...entry, response: { ...entry.response, body: safe.response.body } }));
      const before = structuredClone(col.mock?.rules || []);
      applyCapturedRule(col, rule);
      const old = before.find((item) => !col.mock.rules.some((next) => JSON.stringify(next) === JSON.stringify(item)));
      const mine = old && created.has("mock", col, old);
      if ((!old || mine) && !before.some((item) => ruleContent(item) === ruleContent(rule))) created.add("mock", col, rule);
      await saveMock(state, col, overwriting && old && !mine ? {
        kind: "mock", title: tr`${rule.method} ${short(rule.path)} Mock 규칙을 바꿀까요?`,
        lines: [tr`컬렉션: ${short(col.title)}`], detail: changeText({ rule: old }, { rule }),
      } : null);
      const index = col.mock.rules.findIndex((item) => item.method === rule.method && item.path === rule.path && item.body === rule.body);
      return { index, method: rule.method, path: rule.path, status: rule.status, replaced: overwriting,
        note: "The rule answers while the Mock server runs. Start it with start_mock_server." };
    },

    async get_git_status(args) {
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const info = await git.status(col.id);
      if (!info) return { connected: false, note: "No repository is connected. The user connects one in the app: Git, then open or create a repository." };
      return {
        connected: true, root: info.root, branch: info.branch, changedFiles: info.status, commits: info.commits,
        ...(args.includeDiff === true ? { diff: mask()(redactDiff(await git.diff(col.id))).slice(0, MAX_BODY),
          diffNote: "Values that may be secret are hidden, because this file may still hold ones that were saved long ago." } : {}),
      };
    },

    async commit_collection(args) {
      assertSaved();
      const message = text(args.message, "message");
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const info = await git.status(col.id);
      if (!info) throw Error("No repository is connected to this collection. Ask the user to connect one on the Git screen.");
      const written = await git.save(col);
      try {
        const diff = await git.diff(col.id);
        if (!diff.trim()) return { committed: false, note: "The repository already has this version." };
        await approve({
          kind: "commit",
          title: tr`${short(col.title)} 컬렉션을 커밋할까요?`,
          lines: [tr`저장소: ${short(info.root, 200)}`, tr`브랜치: ${short(info.branch)}`, tr`메시지: ${short(message, 200)}`,
            ...(written.replacedEdits ? [tr("이 파일을 직접 고친 내용이 있었어요. 커밋하면 앱에 있는 내용으로 바뀌어요.")] : [])],
          detail: diff.length > COMMIT_DETAIL ? diff.slice(0, COMMIT_DETAIL) + "\n" + tr`… 뒤에 ${diff.length - COMMIT_DETAIL}자가 더 있어요.` : diff,
        });
        // Another program may have written the file while the person was reading.
        if (!await written.unchanged()) throw Error("The collection file changed while waiting for the answer, so nothing was committed. Try again.");
      } catch (error) {
        await written.putBack();
        throw error;
      }
      const after = await git.commit(col.id, message);
      return { committed: true, branch: after.branch, commit: after.commits?.[0] || null };
    },
  };
  return { has: (name) => Object.hasOwn(tools, name), call: (name, args) => tools[name](args) };
}

// The same rule, whatever the order of its fields and of the defaults the app adds.
const isEmpty = (value) => value === undefined || value === null || value === "" || value === 0 || value === "none" ||
  (typeof value === "object" && !Object.keys(value).length);
const ruleContent = (rule) => JSON.stringify(Object.entries(rule || {}).filter(([, value]) => !isEmpty(value)).sort(([a], [b]) => a < b ? -1 : 1));

module.exports = { ruleContent, historyToolDefinitions, createHistoryTools, maxBodyChars };
