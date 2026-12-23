"use strict";

const { tr } = require("../../i18n.mjs");
const { EXPECT_OPS, MODES, MOST_AT_ONCE, MOST_REQUESTS, readOptions } = require("../concurrent/options.mjs");
const { readRows } = require("../concurrent/data.mjs");
const { summarize } = require("../concurrent/results.mjs");
const { onlyReads } = require("../../ui/response-log.mjs");
const { short } = require("./approvals.cjs");
const { originOf } = require("./origins.cjs");
const { bodyLimit, sentView } = require("./responses.cjs");

// Many MCP clients give up on a call after 60 seconds, and the person may have taken a while to answer.
const WAIT_MS = 8 * 1000, READ_WAIT_MS = 20 * 1000, MOST_GROUPS = 10, GROUP_BODY = 600, MOST_TARGETS = 8;

const id = { type: "string" };
function concurrentToolDefinitions({ overrides, maxBodyChars }) {
  return [
    {
      name: "send_concurrent",
      description: `Send one saved HTTP request many times at once, to see whether something that should happen once happens twice (coupon, payment, stock, signup) or whether the server slows down. mode race (default) opens the connections first and sends all of them at the same moment, up to ${MOST_AT_ONCE}. mode steady keeps concurrency requests open until total are sent, up to ${MOST_REQUESTS}. The user is asked in the app every time, with the address and the count; there is no standing permission. Use it on a local or test server. Returns counts per status, groups of equal response bodies, times, and pass or fail for expect. If it is still running, read the rest with get_concurrent_result.`,
      inputSchema: {
        type: "object",
        properties: {
          collectionId: id, requestId: id,
          environmentId: { type: "string", description: "Default: the environment selected in the app." },
          mode: { type: "string", enum: MODES },
          concurrency: { type: "integer", minimum: 1, maximum: MOST_AT_ONCE, description: "How many at once. Default 10." },
          total: { type: "integer", minimum: 1, maximum: MOST_REQUESTS, description: "steady only: how many in all. Default 100." },
          expect: {
            type: "object", description: 'What must be true, for example {"target":"2xx","op":"exactly","count":1}. target is 2xx, 4xx, 5xx, a status code, or distinct (how many different bodies the 2xx responses had).',
            properties: { target: { type: "string" }, op: { type: "string", enum: EXPECT_OPS }, count: { type: "integer", minimum: 0, maximum: MOST_REQUESTS } },
            required: ["target", "count"], additionalProperties: false,
          },
          data: { type: "array", items: { type: "object" }, maxItems: MOST_REQUESTS, description: 'Values per request: each request uses one row as {{variables}}, for example [{"token":"a"},{"token":"b"}]. Values are taken as written. Starts over when rows run out. {{$index}} is the number of the request, from 1.' },
          overrides,
        },
        required: ["collectionId", "requestId"], additionalProperties: false,
      },
    },
    {
      name: "get_concurrent_result",
      description: "Read the result of send_concurrent again, wait for one that is still running, or read one of its requests and responses in full with number. Sends nothing. Kept until the app closes, for the last few runs.",
      inputSchema: {
        type: "object",
        properties: {
          runId: id,
          number: { type: "integer", minimum: 1, maximum: MOST_REQUESTS, description: "One request of the run, in the order they were made." },
          includeRequests: { type: "boolean", description: "Also list every request: when it was sent, status, time and which body group." },
          maxBodyChars,
        },
        required: ["runId"], additionalProperties: false,
      },
    },
    {
      name: "stop_concurrent",
      description: "Stop a running send_concurrent. What has not been sent stays unsent.",
      inputSchema: { type: "object", properties: { runId: id }, required: ["runId"], additionalProperties: false },
    },
  ];
}

const round = (value) => value === null || value === undefined ? null : Math.round(value * 100) / 100;

// concurrent: { prepare, plan, start, wait, view, item, stop, busy } of the app.
function createConcurrentTools({ concurrent, workspace, collectionById, requestById, environmentFor, changed, approve, door, checkFor, loginFor, mask, typed, refreshMask }) {
  const mine = new Set(); // The person's own runs are not for AI tools to read.
  const text = (value, name) => {
    if (typeof value !== "string" || !value.trim()) throw Error(`${name} must be a non-empty string.`);
    return value.trim();
  };
  const runOf = (args) => {
    const runId = text(args.runId, "runId");
    if (!mine.has(runId)) throw Error(`Run not found: ${runId}. Use the runId send_concurrent returned.`);
    return runId;
  };

  function question(plan, { collection, request, unknown }) {
    const { targets, total, concurrency, mode, script, scriptMoves, tokenFrom } = plan;
    const writing = [...new Set(targets.map(({ method }) => method).filter((method) => !onlyReads(method)))];
    return {
      kind: "concurrent", also: unknown.length ? ["address"] : [],
      title: tr`요청 ${total}개를 보낼까요?`,
      address: targets[0].passedTo || targets[0].origin,
      lines: [
        ...targets.slice(0, MOST_TARGETS).map(({ method, origin, path, paths, count, passedTo }) =>
          `${method} ${mask()(origin + path)}${paths > 1 ? " " + tr`외 주소 ${paths - 1}개` : ""} · ${tr`${count}개`}${passedTo ? " · " + tr`Mock 서버가 ${passedTo}(으)로 넘겨요.` : ""}`),
        ...(targets.length > MOST_TARGETS ? [tr`외 주소 ${targets.length - MOST_TARGETS}개`] : []),
        mode === "race" ? tr`${total}개를 한꺼번에 보내요.` : tr`동시에 ${concurrency}개씩, 모두 ${total}개를 보내요.`,
        ...(tokenFrom ? [tr`먼저 ${tokenFrom}에서 OAuth 2.0 토큰을 한 번 받아요.`] : []),
        ...(unknown.length ? [tr`이 컬렉션에서 처음 쓰는 주소예요: ${unknown.join(", ")}`] : []),
        ...(targets.some(({ local }) => !local) ? [tr("이 컴퓨터가 아닌 서버로 보내요. 보내도 되는 서버인지 확인해요.")] : []),
        ...(writing.length ? [tr`${writing.join(", ")} 요청은 서버의 데이터를 바꿀 수 있어요. ${total}번 처리될 수 있어요.`] : []),
        ...(script ? [scriptMoves ? tr("주소는 스크립트가 정해요. 경로와 쿼리는 요청마다 다를 수 있지만, 여기 적힌 메서드와 서버로만 보내요.") : tr("스크립트가 여기 적힌 메서드, 서버, 경로를 바꾸면 보내지 않아요. 주소의 ? 뒤에 붙는 쿼리는 바뀔 수 있어요.")] : []),
        tr`컬렉션: ${short(collection.title)} · 요청: ${short(request.name || request.url)}`,
      ],
    };
  }

  // One request of a run in the form send_request answers with.
  function whole(item, limit) {
    const { response, request, state, status, sentAt, elapsed, bytes, error, logs, scriptError } = item;
    return {
      state, sentAtMs: round(sentAt), ...(error ? { error } : {}),
      ...sentView({
        status, elapsed: round(elapsed), bytes, logs: logs || [], ...(scriptError ? { scriptError } : {}), ...(request ? { request } : {}),
        ...(response ? { headers: response.headers, body: response.body } : {}),
      }, null, mask(), limit),
      ...(response?.bodyTruncated ? { bodyTruncated: true } : {}),
    };
  }

  async function result(view, { includeRequests = false } = {}) {
    const { phase, rows, options } = view, over = ["done", "stopped", "failed"].includes(phase);
    const sum = summarize(rows, { expect: options.expect, over });
    await refreshMask(); // The person may have changed a secret while it ran.
    const groups = await Promise.all(sum.bodies.slice(0, MOST_GROUPS).map(async ({ status, count, first }) => {
      const { body, bodyCut } = whole(await concurrent.item(view.id, first), GROUP_BODY);
      return { status, count, firstNumber: first + 1, body, ...(bodyCut ? { bodyCut: "Read it with get_concurrent_result and number." } : {}) };
    }));
    return {
      runId: view.id, state: over ? phase : "running", mode: options.mode, concurrency: options.concurrency, total: options.total,
      request: view.sent.targets.slice(0, MOST_TARGETS).map(({ method, origin, path, paths }) => `${method} ${mask()(origin + path)}${paths > 1 ? ` and ${paths - 1} more paths` : ""}`),
      environment: view.sent.environment,
      ...(view.error ? { error: view.error } : {}),
      sent: sum.sent, unsent: sum.unsent, answered: sum.answered, noResponse: sum.lost, failed: sum.failed,
      ...(options.expect ? { expect: options.expect, verdict: over ? sum.verdict : "running" } : {}),
      statuses: Object.fromEntries(sum.statuses.map(({ status, count }) => [status, count])),
      bodyGroups: groups, ...(sum.bodies.length > MOST_GROUPS ? { moreBodyGroups: sum.bodies.length - MOST_GROUPS } : {}),
      medianMs: round(sum.median), p95Ms: round(sum.p95), slowest: sum.slowest ? { number: sum.slowest.index + 1, ms: round(sum.slowest.elapsed) } : null,
      sendSpreadMs: round(view.oneWrite ? view.written : sum.spread), protocol: view.protocol, connections: view.connections,
      ...(over && view.atMost ? { atMostAtOnce: view.atMost, atMostNote: "The server did not take more connections, so fewer than concurrency were open at once." } : {}),
      ...(over && Number.isInteger(view.droppedTo) ? { droppedToAtOnce: view.droppedTo, droppedNote: "Connections ended partway and could not be replaced, so for part of the run only this many were open at once. Times and rates are not those of the full concurrency." } : {}),
      ...(sum.scriptErrors ? { scriptErrors: sum.scriptErrors } : {}),
      note: "sendSpreadMs is when the requests left this computer. When they reached the server is not known. Times and ids that change on every response are left out when bodies are grouped.",
      ...(over ? {} : { next: "Still running. Call get_concurrent_result with runId to wait for the rest, or stop_concurrent." }),
      ...(includeRequests ? { requests: rows.map(({ index, state, status, sentAt, elapsed, loose }) => ({ number: index + 1, state, ...(state === "done" ? { status, ms: round(elapsed), bodyGroup: loose } : {}), sentAtMs: round(sentAt) })) } : {}),
    };
  }

  const tools = {
    async send_concurrent(args) {
      if (!concurrent) throw Error("Concurrent requests are unavailable.");
      const state = await workspace();
      const collection = collectionById(state, text(args.collectionId, "collectionId"));
      const request = requestById(collection, text(args.requestId, "requestId"));
      const environmentId = args.environmentId === undefined ? undefined : text(args.environmentId, "environmentId");
      environmentFor(state, collection, environmentId);
      const { mode, concurrency, total, expect = null } = args;
      if (total !== undefined && mode !== "steady") throw Error("total is for mode steady. With race, concurrency is how many are sent.");
      const options = readOptions({ mode, concurrency, total, expect }), rows = readRows(args.data ?? []);
      const change = args.overrides === undefined ? undefined : changed(request, args.overrides);
      typed(rows.flatMap((row) => Object.values(row)).map(String));
      if (concurrent.busy()) throw Error("Concurrent requests are already being sent in the app. Wait until they are done, then try again.");
      const config = await concurrent.prepare({ collectionId: collection.id, requestId: request.id, environmentId }, { request: change, options, rows });
      const sent = change || request, agent = { beforeSend: checkFor(collection, sent), login: loginFor(collection, sent) };
      const plan = await concurrent.plan(config, agent);
      const origins = [...new Set([...plan.targets.map(({ origin, passedTo }) => passedTo || origin), ...(plan.tokenFrom ? [plan.tokenFrom] : [])].map(originOf))];
      if (origins.includes("")) throw Error(tr("주소를 확인할 수 없어서 보내지 않았어요."));
      const unknown = origins.filter((origin) => !door.known(collection.id, origin));
      await approve(question(plan, { collection, request: sent, unknown }));
      for (const origin of unknown) door.remember(collection.id, origin);
      // Each one still passes the door: a script may turn to another address later.
      const { id: runId } = await concurrent.start(plan.id);
      mine.add(runId);
      const view = await concurrent.wait(runId, WAIT_MS);
      return result(view);
    },
    async get_concurrent_result(args) {
      const runId = runOf(args), limit = bodyLimit(args);
      if (args.number === undefined) return result(await concurrent.wait(runId, READ_WAIT_MS), args);
      const { rows } = concurrent.view(runId);
      if (!Number.isInteger(args.number) || !rows[args.number - 1]) throw Error(`number must be from 1 to ${rows.length}.`);
      const item = whole(await concurrent.item(runId, args.number - 1), limit);
      return { runId, number: args.number, ...item };
    },
    async stop_concurrent(args) {
      const runId = runOf(args);
      concurrent.stop(runId);
      return result(await concurrent.wait(runId, WAIT_MS));
    },
  };
  return { has: (name) => Object.hasOwn(tools, name), call: (name, args) => tools[name](args) };
}

module.exports = { concurrentToolDefinitions, createConcurrentTools };
