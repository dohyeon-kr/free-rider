"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { tr } = require("../../i18n.mjs");
const { createActivity } = require("./activity.cjs");
const { createApprovals } = require("./approvals.cjs");
const { createMcpControl } = require("./control.cjs");
const { McpPreference } = require("./preference.cjs");
const { usedByPerson } = require("./send-guard.cjs");
const { createLocalMcpHttpServer, createMcpServer } = require("./server.cjs");
const { createRealtimeManager } = require("../realtime/index.cjs");
const { readyToSend } = require("../runner/ready.mjs");
const { shareCollection } = require("../workspace/share.mjs");

const COLLECTION_FILE = "open-api.collection.json";
const MAX_EVENTS = 200;

// Connects the MCP tools to the running app: main.cjs does the work, this file
// decides what an agent may ask of it.
// callApp(channel, ...args): the app's own handler, as if the page had called it.
// notify(state): tells the page; attention(): the window should be noticed.
function createMcpApp({ version, folder, port, main, callApp, notify, reload, attention, fetcher }) {
  const preference = new McpPreference(folder);
  const activity = createActivity({ onChange: changed });
  const approvals = createApprovals({ show(request) {
    if (request) {
      if (!main.window() || main.window().isDestroyed()) throw Error("No window");
      attention();
    }
    changed();
  } });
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

  async function runSavedRequest(ids, { request: changedRequest, beforeSend } = {}) {
    if (typeof beforeSend !== "function") throw Error("A request from an agent needs the destination check.");
    const state = await loadWorkspace();
    const { collection, request, environment } = saved(state, ids);
    return main.sendForAgent(
      readyToSend(changedRequest || request),
      structuredClone(environment),
      structuredClone(collection),
      structuredClone(collection.interceptors || state.globalScripts || {}),
      beforeSend,
    );
  }

  // Opens an SSE or WebSocket request for a while and returns what came in.
  async function listen({ collection, request, environment, beforeSend, listenMs, messages }) {
    const kind = request.type;
    const prepared = await callApp("realtime-prepare", request, environment, collection);
    const headers = kind === "sse" ? prepared.headers : {}; // WebSocket cannot carry headers here either.
    await beforeSend({ url: prepared.url, headers, body: messages.join("\n") });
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
    // Returns how to put the file back when the person does not want the commit.
    async save(collection) {
      const repository = main.gitFor(collection.id);
      const file = path.join((await repository.status()).root, COLLECTION_FILE);
      const before = await fs.readFile(file).catch(() => null);
      await repository.save(shareCollection(collection));
      return () => before === null ? fs.rm(file, { force: true }) : fs.writeFile(file, before);
    },
  };

  const reloadWorkspace = async () => reload();
  const rpc = createMcpServer({
    name: "free-rider",
    version,
    loadWorkspace,
    runSavedRequest,
    listen,
    loadNetworkHistory: () => callApp("network-history"),
    mockState: () => callApp("mock-state"),
    mockUpstream: () => main.mockUpstream(),
    mockStart: (config) => callApp("mock-start", config),
    mockStop: () => callApp("mock-stop"),
    mockSelectScenario: (id) => callApp("mock-scenario-select", id),
    mockAcquireScenario: (id) => callApp("mock-scenario-acquire", id),
    mockReleaseScenario: (token) => callApp("mock-scenario-release", token),
    mockUpdate: (config) => callApp("mock-update", config),
    async saveCollectionInterceptors({ collectionId, interceptors }) {
      const state = await loadWorkspace();
      const collection = state.collections.find((item) => item.id === collectionId);
      if (!collection) throw Error(`Collection not found: ${collectionId}`);
      if (main.isDirty()) throw Error("Save the Free Rider workspace before changing interceptors through MCP.");
      collection.interceptors = structuredClone(interceptors);
      await callApp("workspace-save", state);
      reload();
      return collection.interceptors;
    },
    async loadGeneratedSpec({ collection }) {
      if (collection.sourceFile) {
        const result = await callApp("sync-spec-file", collection.sourceFile);
        return { generated: result.requests || [], title: result.title || collection.title || "", baseUrl: result.baseUrl || "" };
      }
      if (String(collection.source || "").trim())
        return callApp("sync-spec", collection.source, collection.requests || [], { type: "swagger" });
      throw Error("This collection has no linked OpenAPI spec. Link one with set_openapi_source, or pass document to review_openapi.");
    },
    saveWorkspace: (state) => callApp("workspace-save", state),
    hasUnsavedChanges: () => main.isDirty(),
    reloadWorkspace,
    approve: (question) => approvals.ask(question),
    activity,
    capturedValues: () => main.capturedValues(),
    cookies: () => main.apiSession().cookies.get({}),
    async isUsualAddress(collectionId, origin) {
      return preference.allowed(collectionId, origin) ||
        usedByPerson(await callApp("network-history"), collectionId, origin);
    },
    allowAddress: (collectionId, origin) => preference.allow(collectionId, origin),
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
      const next = activity.undone(String(id), await loadWorkspace());
      await callApp("workspace-save", next);
      activity.markUndone(String(id));
      reload();
      return state();
    },
    async stop() {
      approvals.close();
      await server.stop();
    },
  };
}

module.exports = { createMcpApp };
