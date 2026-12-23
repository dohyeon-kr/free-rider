"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { tr } = require("../../i18n.mjs");
const { createActivity } = require("./activity.cjs");
const { createApprovals } = require("./approvals.cjs");
const { createMcpControl } = require("./control.cjs");
const { McpPreference } = require("./preference.cjs");
const { createDestinations } = require("./destinations.cjs");
const { createLocalMcpHttpServer, createMcpServer } = require("./server.cjs");
const { createRealtimeManager } = require("../realtime/index.cjs");
const { redactUrl } = require("./redact.cjs");
const { readyToSend } = require("../runner/ready.mjs");
const { shareCollection } = require("../workspace/share.mjs");

const COLLECTION_FILE = "open-api.collection.json";
const MAX_EVENTS = 200;

// Connects the MCP tools to the running app: main.cjs does the work, this file
// decides what an agent may ask of it.
// callApp(channel, ...args): the app's own handler, as if the page had called it.
// notify(state): tells the page; attention(): the window should be noticed.
function createMcpApp({ version, folder, port, main, callApp, notify, attention, fetcher }) {
  const preference = new McpPreference(folder);
  const activity = createActivity({ onChange: changed });
  const approvals = createApprovals({ show(request) {
    if (request) {
      if (!main.window() || main.window().isDestroyed()) throw Error("No window");
      attention();
    }
    changed();
  } });
  // Every request of an AI tool passes here, and so do the person's own after
  // an AI tool changed something. main.cjs asks it right before sending.
  const door = createDestinations({
    preference,
    history: () => main.networkEntries(),
    ask: (question) => approvals.ask(question),
    mock() {
      const url = main.mockStatus().url;
      return url ? { url, collectionId: main.mockStatus().collectionId, target: (sent) => main.mockTarget(sent) } : null;
    },
  });
  main.useDoor(door);
  let control = null, waiting = null;

  function state() {
    return { ...control.state(), activity: activity.list(), approval: approvals.current(), remembered: approvals.remembered() };
  }
  // Many reads in a row are one update of the screen.
  function changed() {
    waiting ||= setTimeout(() => {
      waiting = null;
      if (control) notify(state());
    }, 50);
  }

  const loadWorkspace = async () => (await callApp("workspace-load", { peek: true })) || { collections: [] };

  function saved(state, { collectionId, requestId, environmentId }) {
    const collection = state.collections.find((item) => item.id === collectionId);
    if (!collection) throw Error(`Collection not found: ${collectionId}`);
    const request = (collection.requests || []).find((item) => item.id === requestId);
    if (!request) throw Error(`Request not found: ${requestId}`);
    const wanted = environmentId || state.selectedEnvironments?.[collection.id] || collection.defaultEnvironment;
    const environment = (collection.environments || []).find((item) => item.id === wanted) || collection.environments?.[0];
    if (!environment) throw Error("This collection has no environment.");
    return { collection, request, environment };
  }

  async function runSavedRequest(ids, { request: changedRequest, beforeSend, login } = {}) {
    if (typeof beforeSend !== "function") throw Error("A request from an agent needs the destination check.");
    const state = await loadWorkspace();
    const { collection, request, environment } = saved(state, ids);
    return main.sendForAgent(
      readyToSend(changedRequest || request),
      structuredClone(environment),
      structuredClone(collection),
      structuredClone(collection.interceptors || state.globalScripts || {}),
      { beforeSend, login },
    );
  }

  // One saved request many times at once. The tools ask first and then send exactly what was asked about.
  const concurrent = {
    async prepare(ids, { request: changedRequest, options, rows }) {
      const state = await loadWorkspace();
      const { collection, request, environment } = saved(state, ids);
      return structuredClone({ request: readyToSend(changedRequest || request), environment, collection, interceptors: collection.interceptors || state.globalScripts || {}, options, rows });
    },
    plan: (config) => main.concurrent.plan(config, { agent: true }),
    start: (config, targets, beforeSend) => main.concurrent.start(config, { targets, agent: true, beforeSend }),
    wait: (id, ms) => main.concurrent.wait(id, ms), view: (id) => main.concurrent.view(id), item: (id, index) => main.concurrent.item(id, index),
    stop: (id) => main.concurrent.stop(id), busy: () => main.concurrent.busy(),
  };

  // Opens an SSE or WebSocket request for a while and returns what came in.
  async function listen({ collection, request, environment, beforeSend, login, listenMs, messages }) {
    const kind = request.type;
    const prepared = await main.prepareRealtimeForAgent(request, environment, collection, { beforeSend, login });
    const headers = kind === "sse" ? prepared.headers : {}; // WebSocket cannot carry headers here either.
    await beforeSend({ url: prepared.url, method: "GET", headers, body: messages.join("\n") });
    const events = [];
    let finish, manager, id, dropped = 0;
    const done = new Promise((resolve) => { finish = resolve; });
    manager = createRealtimeManager({
      fetcher,
      emit({ id: _id, kind: _kind, headers: _headers, ...event }) {
        if (events.length < MAX_EVENTS) events.push(event);
        else dropped += 1;
        if (event.type === "open" && kind === "websocket")
          for (const message of messages) manager.send(id, message);
        if (event.type === "closed") finish();
      },
    });
    ({ id } = manager.open({ kind, url: prepared.url, headers, protocols: request.websocket?.protocols, autoReconnect: false }));
    const timer = setTimeout(finish, listenMs);
    await done;
    clearTimeout(timer);
    manager.closeAll();
    return { type: kind, url: prepared.url, opened: events.some((event) => event.type === "open"), events, ...(dropped ? { dropped } : {}) };
  }

  const git = {
    status: async (id) => main.gitFor(id)?.status() || null,
    diff: (id) => main.gitFor(id).diff(),
    commit: (id, message) => main.gitFor(id).commit(message),
    // Writes the file and returns how to put it back. That is only done, and only
    // committed, while the file is still the one written here.
    async save(collection) {
      const repository = main.gitFor(collection.id);
      const { root, status } = await repository.status();
      const file = path.join(root, COLLECTION_FILE);
      const read = () => fs.readFile(file).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
      const equal = (a, b) => a === null || b === null ? a === b : a.equals(b);
      const before = await read();
      await repository.save(shareCollection(collection));
      const written = await read();
      const unchanged = async () => equal(await read(), written);
      return {
        unchanged,
        replacedEdits: JSON.stringify(status || "").includes(COLLECTION_FILE) && before !== null && !equal(before, written),
        async putBack() {
          if (!await unchanged()) return;
          if (before === null) await fs.rm(file, { force: true });
          else await fs.writeFile(file, before);
        },
      };
    },
  };

  const rpc = createMcpServer({
    name: "free-rider",
    version,
    loadWorkspace,
    runSavedRequest,
    listen,
    concurrent,
    loadNetworkHistory: async () => main.networkEntries(),
    mockState: () => callApp("mock-state"),
    mockStart: (config) => callApp("mock-start", config),
    mockStop: () => callApp("mock-stop"),
    mockSelectScenario: (id) => callApp("mock-scenario-select", id),
    mockAcquireScenario: (id) => callApp("mock-scenario-acquire", id),
    mockReleaseScenario: (token) => callApp("mock-scenario-release", token),
    mockUpdate: (config) => callApp("mock-update", config),
    async loadGeneratedSpec({ collection, approve }) {
      if (collection.sourceFile) {
        const result = await callApp("sync-spec-file", collection.sourceFile);
        return { generated: result.requests || [], title: result.title || collection.title || "", baseUrl: result.baseUrl || "" };
      }
      const source = String(collection.source || "").trim();
      if (source) {
        await door.agent({ collection, name: tr("OpenAPI 명세 읽기"), url: source, method: "GET", approve, detail: "GET " + redactUrl(source) });
        return callApp("sync-spec", source, collection.requests || [], { type: "swagger" });
      }
      throw Error("This collection has no linked OpenAPI spec. Link one with set_openapi_source, or pass document to review_openapi.");
    },
    saveWorkspace: (_state, changes) => main.saveForAgent(changes),
    hasUnsavedChanges: () => main.isDirty(),
    approve: (question) => approvals.ask(question),
    activity,
    capturedValues: () => main.capturedValues(),
    oauthSecrets: () => main.oauthSecrets?.() || [],
    oauthStatus: (...place) => main.oauthStatus?.(...place) || null,
    cookies: () => main.apiSession().cookies.get({}),
    door,
    git,
  });

  const server = createLocalMcpHttpServer(rpc, { port });
  control = createMcpControl({
    server, preference, onChange: changed,
    // Turning it off also ends what an agent was in the middle of.
    onStop() {
      rpc.cancel();
      approvals.close();
      main.stopAgentRequests();
    },
  });

  return {
    state,
    door,
    launch: () => control.launch(),
    async toggle(enabled) {
      await control.toggle(enabled);
      return state();
    },
    noticeSeen() {
      control.noticeSeen();
      return state();
    },
    answer: (id, allowed, remember) => approvals.answer(String(id), allowed === true, remember === true),
    forget() {
      approvals.forget();
      return state();
    },
    async undo(id) {
      if (main.isDirty()) throw Error(tr("저장하지 않은 변경이 있어요. 저장한 뒤에 되돌려요."));
      try {
        await main.saveForAgent(activity.undoing(String(id)));
      } catch (error) {
        throw error.changedMeanwhile ? Error(tr("그 뒤에 같은 컬렉션이 또 바뀌었어요. 나중에 바뀐 것부터 되돌려요.")) : error;
      }
      activity.markUndone(String(id));
      return state();
    },
    async stop() {
      approvals.close();
      await server.stop();
    },
  };
}

module.exports = { createMcpApp };
