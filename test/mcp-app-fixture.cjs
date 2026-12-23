// The real MCP app layer on top of the real runner and Mock server, with the
// parts of main.cjs that need Electron replaced by small stand-ins.
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createSender, withHidden } = require("../src/modules/runner/send.cjs");
const { createConcurrent } = require("../src/modules/concurrent/index.cjs");
const { createOAuth } = require("../src/modules/auth/oauth.cjs");
const { TokenStore } = require("../src/modules/auth/token-store.cjs");
const { EnvironmentStore } = require("../src/modules/env/index.cjs");
const { applyChanges } = require("../src/modules/workspace/changes.cjs");
const { createMockServer } = require("../src/modules/mock/server.cjs");
const { createMcpApp } = require("../src/modules/mcp/app.cjs");

// Test files run side by side, so each gets its own port.
const MOCK_PORT = 20000 + process.pid % 30000;

const SECRETS = {
  API_KEY: "env-key-81f3c2",
  DB_PASSWORD: "hunter2",
  bearer: "typed-bearer-55aa",
  basic: "typed-basic-pw",
  header: "typed-header-99bb",
  query: "typed-query-77cc",
  body: "typed-body-33dd",
  script: "typed-script-44ee",
  folder: "typed-folder-66ff",
  mock: "typed-mock-11ab",
  cookie: "cookie-value-abcdef",
  issued: "issued-token-1234567890abcdef",
  other: "other-collection-key-5150",
};

const request = (id, extra = {}) => ({
  id, name: id, group: "", type: "http", method: "GET", url: "{{baseUrl}}/" + id, query: [], headers: [], vars: [],
  body: "", bodyType: "json", authConfig: { type: "inherit" }, extract: {}, manual: true, ...extra,
});

async function openServer(t, handler) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (handler) return handler(req, res, body);
    res.setHeader("Content-Type", "application/json");
    if (req.url.startsWith("/login")) return res.end(JSON.stringify({ accessToken: SECRETS.issued, user: { id: 7 } }));
    if (req.url.startsWith("/fail")) { res.statusCode = 422; return res.end(JSON.stringify({ message: "quantity must be a number", got: req.headers["x-api-key"] })); }
    // Sends back everything it got: the worst server for keeping secrets.
    res.end(JSON.stringify({ id: 1, url: req.url, seen: req.headers, body }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: "http://127.0.0.1:" + server.address().port };
}

function workspace(baseUrl) {
  return {
    selectedEnvironments: { shop: "local" },
    mockServer: { port: MOCK_PORT },
    collections: [{
      id: "shop", version: 3, title: "Shop", description: "", source: "", vars: [],
      headers: [{ key: "X-Trace", value: SECRETS.header, enabled: true }, { key: "Authorization-Extra", value: SECRETS.header, enabled: true }],
      authConfig: { type: "bearer", token: SECRETS.bearer },
      folders: [{ path: "admin", headers: [{ key: "X-Auth-Token", value: SECRETS.folder, enabled: true }], vars: [], authConfig: { type: "basic", username: "root", password: SECRETS.basic } }],
      interceptors: { enabled: true, before: `req.headers.set("X-Script-Token", "${SECRETS.script}")`, after: 'ctx.log("key " + ctx.env.get("API_KEY"))' },
      mock: { rules: [{ method: "GET", path: "/orders", mode: "mock", status: 200, responseMode: "custom", contentType: "application/json", body: `{"token":"${SECRETS.mock}"}` }], scenarios: [{ id: "busy", name: "Busy" }] },
      environments: [
        { id: "local", name: "Local", values: { baseUrl, API_KEY: SECRETS.API_KEY, DB_PASSWORD: SECRETS.DB_PASSWORD, page: "2" }, disabled: ["DB_PASSWORD"] },
        { id: "prod", name: "Prod", values: { baseUrl: "https://api.shop.example", API_KEY: "prod-key-000111" } },
      ],
      requests: [
        request("login", { method: "POST", body: `{"id":"kim","password":"${SECRETS.body}"}`, extract: { accessToken: "$.accessToken" }, authConfig: { type: "none" } }),
        request("orders", { query: [{ key: "api_key", value: SECRETS.query, enabled: true }, { key: "page", value: "{{page}}", enabled: true }], headers: [{ key: "X-Api-Key", value: "{{API_KEY}}", enabled: true }],
          responses: { 200: { description: "OK", content: { "application/json": { schema: { type: "object", required: ["id"], properties: { id: { type: "string" } } } } } } } }),
        request("fail", { method: "POST", group: "admin", body: '{"quantity":"{{API_KEY}}"}' }),
      ],
      rides: [{ id: "ride", name: "Check", stopOnFailure: false, steps: [{ id: "s1", requestId: "login" }, { id: "s2", requestId: "orders" }] }],
      activeRideId: "ride",
    }, {
      id: "other", version: 3, title: "Other", description: "", vars: [], headers: [], authConfig: { type: "none" }, folders: [], requests: [request("ping")],
      environments: [{ id: "o1", name: "Local", values: { baseUrl, SECRET_KEY: SECRETS.other } }],
    }],
  };
}

async function openApp(t, { baseUrl, state = workspace(baseUrl), answer = () => true, usual = [baseUrl], waitMs, folder = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-app-")), history = [], beforeSave = null, openBrowser = async () => {} } = {}) {
  let stored = JSON.stringify(state), dirty = false, revision = 0, door = null;
  const runtime = new EnvironmentStore(), asked = [], states = [], sends = [], events = [];
  const oauth = createOAuth({ store: new TokenStore(), openBrowser });
  const mock = createMockServer({
    onEntry: (entry, collection) => history.unshift(withHidden(entry, { collection, runtime, tokens: oauth.secrets(collection?.id) })),
    beforeForward: (target) => door.forward(target),
  });
  // Addresses the person used before, as Track of an earlier version remembers them.
  for (const [index, url] of usual.filter(Boolean).entries())
    for (const collectionId of ["shop", "other"])
      history.push({ id: `user-${index}-${collectionId}`, at: 1, collectionId, requestId: "", name: "by hand", request: { method: "GET", url: url + "/x", headers: {} }, response: { status: 200, headers: {}, body: "" }, cookies: {} });
  const sender = createSender({
    runtime, door: () => door, cookies: async () => [{ name: "sid", value: SECRETS.cookie }], fetcher: fetch, publish: (entry) => history.unshift(entry), oauth,
  });
  const concurrent = createConcurrent({
    sender, resolveFile: () => { throw Error("no files here"); }, cookies: async () => [{ name: "sid", value: SECRETS.cookie }],
    through: (sent) => { const { url } = mock.status(); return url && new URL(url).port === new URL(sent.url).port ? mock.target(sent) : null; },
    person: (sent) => door.person(sent), emit: (event) => events.push(structuredClone(event)),
  });
  const main = {
    concurrent,
    window: () => ({ isDestroyed: () => false }),
    isDirty: () => dirty,
    capturedValues: () => runtime.captured(),
    oauthSecrets: () => oauth.secrets(),
    oauthStatus: (sent, environment, collection) => {
      const place = { request: sent, environment, collection };
      return sender.oauthTarget(place) ? sender.oauthActions(place).status() : null;
    },
    networkEntries: () => history,
    mockStatus: () => mock.status(),
    mockTarget: (sent) => mock.target(sent),
    useDoor(value) { door = value; },
    gitFor: () => app.repository || null,
    apiSession: () => ({ cookies: { get: async () => [{ name: "sid", value: SECRETS.cookie }] } }),
    stopAgentRequests: () => concurrent.stopAgent(),
    async sendForAgent(sent, environment, collection, interceptors, agent) {
      const result = await sender.send({ request: sent, environment, collection, interceptors, agent });
      sends.push(result.request);
      return result;
    },
    prepareRealtimeForAgent: (sent, environment, collection, agent) => sender.prepareRealtime(sent, environment, collection, { agent }),
    async saveForAgent(changes) {
      await beforeSave?.(app);
      const value = JSON.parse(stored);
      applyChanges(value, changes);
      stored = JSON.stringify(value);
      revision += 1;
    },
  };
  // What the person does in the app: the same sender, without an agent.
  const person = {
    oauth(requestId, { collectionId = "shop", environmentId } = {}) {
      const collection = JSON.parse(stored).collections.find((item) => item.id === collectionId);
      return sender.oauthActions({ request: collection.requests.find((item) => item.id === requestId), collection,
        environment: collection.environments.find((item) => item.id === environmentId) || collection.environments[0] });
    },
    send(requestId, { collectionId = "shop", environmentId, change = {} } = {}) {
      const value = JSON.parse(stored), collection = value.collections.find((item) => item.id === collectionId);
      const wanted = environmentId || value.selectedEnvironments?.[collectionId];
      return sender.send({
        request: { ...collection.requests.find((item) => item.id === requestId), ...change }, collection,
        environment: collection.environments.find((item) => item.id === wanted) || collection.environments[0], interceptors: collection.interceptors,
      });
    },
  };
  const channels = {
    "workspace-load": async () => JSON.parse(stored),
    "mock-state": async () => mock.status(),
    "mock-start": async (config) => { door.mockStarted(); return mock.start(config); },
    "mock-stop": async () => mock.stop(),
    "mock-scenario-select": async (id) => mock.selectScenario(id),
    "mock-scenario-acquire": async (id) => mock.acquireScenario(id),
    "mock-scenario-release": async (token) => mock.releaseScenario(token),
    "mock-update": async (config) => mock.configure(config),
    "sync-spec": async (source) => {
      const { parseSpec, operations } = require("../src/core.cjs");
      const doc = parseSpec(await (await fetch(source)).text());
      return { generated: operations(doc), title: doc.info?.title || "", baseUrl: "" };
    },
  };
  const app = {};
  const mcp = createMcpApp({
    version: "test", folder, port: 0, main,
    callApp: async (channel, ...args) => {
      if (!channels[channel]) throw Error("No channel " + channel);
      return channels[channel](...args);
    },
    notify(next) {
      states.push(next);
      const question = next.approval;
      if (!question || asked.some((item) => item.id === question.id)) return;
      asked.push(question);
      const reply = answer(question);
      if (reply !== undefined) mcp.answer(question.id, reply === true || reply === "session", reply === "session");
    },
    attention() {}, fetcher: fetch,
  });
  const { url } = await mcp.launch();
  t.after(async () => { await mcp.stop(); concurrent.close(); await mock.stop(); fs.rmSync(folder, { recursive: true, force: true }); });

  async function rpc(method, params = {}) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "test-agent/1" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return response.json();
  }
  async function raw(name, args = {}) {
    const { result } = await rpc("tools/call", { name, arguments: args });
    return { text: result.content[0].text, failed: result.isError === true };
  }
  async function call(name, args) {
    const { text, failed } = await raw(name, args);
    if (failed) throw Error(text);
    return JSON.parse(text);
  }
  return Object.defineProperties(app, Object.getOwnPropertyDescriptors({
    mcp, call, raw, rpc, asked, concurrent, events, sends, states, folder, person, mock, runtime, oauth,
    get saved() { return JSON.parse(stored); },
    set saved(value) { stored = JSON.stringify(value); },
    get reloads() { return revision; },
    get history() { return history; },
    set dirty(value) { dirty = value; },
    collection: (id = "shop") => JSON.parse(stored).collections.find((item) => item.id === id),
  }));
}

module.exports = { MOCK_PORT, SECRETS, openApp, openServer, request, workspace };
