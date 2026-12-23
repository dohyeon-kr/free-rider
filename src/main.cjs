const {
  app,
  autoUpdater,
  BrowserWindow,
  ipcMain,
  dialog,
  session,
  safeStorage,
  clipboard,
  Menu,
} = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { parseSpec, operations, synchronize, parseEnv } = require("./core.cjs");
const { execute, fetchText } = require("./network.cjs");
const { createMockServer } = require("./modules/mock/server.cjs");
const { serverUrl } = require("./modules/sync/server.cjs");
const { readSpecSource } = require("./modules/sync/source.cjs");
const {
  EnvironmentStore,
  mergeVariableScopes,
} = require("./modules/env/index.cjs");
const { activeValues, explainOff } = require("./modules/env/active.mjs");
const { WorkspaceStore } = require("./modules/workspace/index.cjs");
const { shareCollection } = require("./modules/workspace/share.mjs");
const { parseCollectionFile } = require("./modules/workspace/collection-file.cjs");
const { resolveShortcut } = require("./shortcut-keys.mjs");
const { createWindowCommands } = require("./window-commands.cjs");
const { macMenu } = require("./mac-menu.cjs");
const {
  effectiveRequest,
  rows,
} = require("./modules/runner/context.cjs");
const {
  applyAuth,
  interpolate,
  resolveRequestTarget,
} = require("./modules/runner/request.cjs");
const { EnvironmentFiles } = require("./modules/env/files.cjs");
const { createUpdateController } = require("./modules/update/index.cjs");
const { LanguagePreference } = require("./modules/language.cjs");
const { setLanguage, tr } = require("./i18n.mjs");
// The smoke test must not touch the settings of the person running it.
const languagePreference = new LanguagePreference(process.argv.includes("--smoke-test")
  ? path.dirname(require("./smoke.cjs").workspacePath)
  : app.getPath("userData"));
function applyLanguage() {
  const current = languagePreference.current(app.getPreferredSystemLanguages());
  setLanguage(current);
  return { choice: languagePreference.choice, current };
}
const environmentFiles = new EnvironmentFiles();
const specFiles = new Set();
const requestFiles = new Map();
const MAX_REQUEST_FILE_BYTES = 25 * 1024 * 1024;
const NETWORK_HISTORY_LIMIT = 200;
const NETWORK_BODY_LIMIT = 512 * 1024;
const { GitWorkspace } = require("./modules/git/index.cjs");
let win,
  controller,
  workspace,
  networkStore,
  apiSession,
  updater,
  dirty = false,
  started = false,
  smokeRunning = false,
  quitting = false,
  resumeClose = null,
  networkEntries = [];
const runtime = new EnvironmentStore(),
  git = new Map(),
  replayRequests = new Map();
// Repository folder last connected to each collection. Only folders chosen in a
// native dialog get here; the renderer cannot add one.
const gitRoots = new Map();
async function rememberGitRoot(id, root) {
  gitRoots.set(String(id), root);
  // The connection works even if remembering it fails.
  await workspace.patch((value) => {
    value.gitRoots = Object.fromEntries(gitRoots);
  }).catch((error) => console.error("git folder was not remembered", error));
}
function gitFor(id) {
  if (!git.has(id)) git.set(id, new GitWorkspace());
  return git.get(id);
}
const page = pathToFileURL(path.join(__dirname, "index.html")).href;
function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== page
    )
      throw Error("Invalid sender");
    return fn(...args);
  });
}
// The window waits for the answer, and the menu must not change what is behind it.
let choosing = 0;
async function whileChoosing(show) {
  choosing++;
  try { return await show(); } finally { choosing--; }
}
async function chooseOpen(options) {
  if(process.argv.includes("--smoke-test")) {
    const fixture=require("./smoke.cjs").chooseFile(options);
    if(!fixture) throw Error(`Smoke file chooser has no fixture for ${options.title || options.filters?.[0]?.name || options.properties?.join(",") || "unknown"}`);
    console.log("[smoke] file chooser", options.title || options.filters?.[0]?.name || options.properties?.join(","), fixture);
    return {canceled:false,filePaths:[fixture]};
  }
  return whileChoosing(() => dialog.showOpenDialog(win,options));
}
async function readChosen(filters) {
  const r = await chooseOpen({
    properties: ["openFile"],
    filters,
  });
  if (r.canceled) return null;
  const stat = await fs.stat(r.filePaths[0]);
  if (stat.size > 10 * 1024 * 1024) throw Error(tr("파일은 10MB 이하여야 합니다."));
  return fs.readFile(r.filePaths[0], "utf8");
}
function requestFileId(value) {
  const id = String(value || "");
  if (!id || id.length > 240 || /[\u0000-\u001f]/.test(id))
    throw Error(tr("올바르지 않은 파일 슬롯입니다."));
  return id;
}
function requestFileType(filename) {
  return ({
    ".json": "application/json",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".zip": "application/zip",
  })[path.extname(filename).toLowerCase()] || "application/octet-stream";
}
async function resolveRequestFile(id, part = {}) {
  const key = requestFileId(id);
  const file = requestFiles.get(key);
  if (!file)
    throw Error(tr`${part.name || part.key || tr("업로드")} 파일을 다시 선택하세요.`);
  let stat;
  try {
    stat = await fs.stat(file.path);
  } catch {
    requestFiles.delete(key);
    throw Error(tr`${file.name} 파일을 다시 선택하세요.`);
  }
  if (!stat.isFile()) throw Error(tr`${file.name}은 파일이 아닙니다.`);
  if (stat.size > MAX_REQUEST_FILE_BYTES)
    throw Error(tr("첨부 파일은 각각 25MB 이하여야 합니다."));
  return {
    data: await fs.readFile(file.path),
    name: file.name,
    type: file.type,
  };
}
function bodyForHistory(body) {
  if (body === undefined || body === null) return "";
  if (typeof body === "string")
    return body.length > NETWORK_BODY_LIMIT
      ? body.slice(0, NETWORK_BODY_LIMIT)
      : body;
  return body;
}
function responseForHistory(result) {
  const body = String(result.body || "");
  return {
    status: result.status || 0,
    statusText: result.statusText || "",
    headers: result.headers || {},
    body:
      body.length > NETWORK_BODY_LIMIT
        ? body.slice(0, NETWORK_BODY_LIMIT)
        : body,
    bodyTruncated: body.length > NETWORK_BODY_LIMIT,
    bodyHash: result.bodyHash,
    bytes: result.bytes || 0,
    elapsed: result.elapsed || 0,
    error: result.error || "",
  };
}
function persistNetworkHistory() {
  if (!networkStore) return;
  networkStore.save({ entries: networkEntries }).catch((error) =>
    console.error("network history save failed", error),
  );
}
function publishNetworkEntry(entry, replay = null) {
  networkEntries.unshift(entry);
  networkEntries = networkEntries.slice(0, NETWORK_HISTORY_LIMIT);
  if (replay) replayRequests.set(entry.id, replay);
  const keep = new Set(networkEntries.map((item) => item.id));
  for (const id of replayRequests.keys())
    if (!keep.has(id)) replayRequests.delete(id);
  persistNetworkHistory();
  if (win && !win.isDestroyed()) win.webContents.send("network-entry", entry);
}
const mockServer = createMockServer({ onEntry: entry => publishNetworkEntry(entry) });
async function runRequest(request, environment, collection, interceptors) {
  if (controller) throw Error(tr("요청이 실행 중입니다."));
  controller = new AbortController();
  const startedAt = Date.now();
  let requestCookies = [];
  let preparedRequest = {
    url: request?.url || "",
    method: request?.method || "GET",
    headers: {},
    body: request?.body || "",
  };
  try {
    const context = effectiveRequest(collection || {}, request);
    const environmentValues = activeValues(environment);
    const scope = {
      ...environment,
      values: mergeVariableScopes(context.vars, environmentValues, context.scopedVars),
      id: (collection?.id || "default") + ":" + environment.id,
    };
    const vars = runtime.resolve(scope);
    const fetcher = async (url, options) => {
      requestCookies = await apiSession.cookies.get({ url });
      return apiSession.fetch(url, { ...options, credentials: "include" });
    };
    const r = await execute(
      context.request,
      vars,
      controller.signal,
      interceptors,
      environmentValues,
      resolveRequestFile,
      fetcher,
    );
    preparedRequest = r.request || preparedRequest;
    runtime.remove(scope.id,r.deleted || []);
    runtime.capture(scope.id, r.variables);
    const result = {
      ...r,
      variables: Object.keys(r.variables),
    };
    const currentCookies = await apiSession.cookies.get({ url: preparedRequest.url });
    const entry = {
      id: randomUUID(),
      at: startedAt,
      collectionId: collection?.id || "",
      collectionTitle: collection?.title || "",
      requestId: request?.id || "",
      environmentName: environment?.name || "",
      name: request?.name || preparedRequest.url,
      replayable: true,
      request: {
        ...preparedRequest,
        body: bodyForHistory(preparedRequest.body),
      },
      response: responseForHistory(result),
      cookies: {
        request: requestCookies,
        current: currentCookies,
        setCookie: result.setCookies || [],
      },
      timing: result.timing || { waiting: 0, download: 0, total: result.elapsed || 0 },
    };
    publishNetworkEntry(entry, structuredClone({ request, environment, collection, interceptors }));
    return result;
  } catch (error) {
    explainOff(error, environment);
    const entry = {
      id: randomUUID(),
      at: startedAt,
      collectionId: collection?.id || "",
      collectionTitle: collection?.title || "",
      requestId: request?.id || "",
      environmentName: environment?.name || "",
      name: request?.name || preparedRequest.url || "Request",
      replayable: true,
      request: {
        ...preparedRequest,
        body: bodyForHistory(preparedRequest.body),
      },
      response: {
        status: 0,
        statusText: "",
        headers: {},
        body: "",
        bodyTruncated: false,
        bytes: 0,
        elapsed: Date.now() - startedAt,
        error: error.message,
      },
      cookies: { request: requestCookies, current: [], setCookie: [] },
      timing: { waiting: 0, download: 0, total: Date.now() - startedAt },
    };
    publishNetworkEntry(entry, structuredClone({ request, environment, collection, interceptors }));
    throw error;
  } finally {
    controller = null;
  }
}
function prepareRealtimeRequest(request, environment, collection) {
  try {
    return realtimeRequest(request, environment, collection);
  } catch (error) {
    throw explainOff(error, environment);
  }
}
function realtimeRequest(request, environment, collection) {
  const context = effectiveRequest(collection || {}, request || {});
  const scope = {
    ...(environment || {}),
    values: mergeVariableScopes(
      context.vars,
      activeValues(environment),
      context.scopedVars,
    ),
    id: (collection?.id || "default") + ":" + (environment?.id || "default"),
  };
  const vars = runtime.resolve(scope);
  const target = resolveRequestTarget(context.request, vars);
  const scopedVariables = target.variables;
  const url = new URL(target.url);
  for (const parameter of target.parameters)
    if (parameter.location !== "path")
      url.searchParams.append(parameter.key, parameter.value);
  const headers = Object.fromEntries(
    rows(context.request.headers).map(([key, value]) => [
      key,
      interpolate(value, scopedVariables),
    ]),
  );
  applyAuth(headers, context.request.authConfig, scopedVariables);
  return { url: url.toString(), headers };
}

async function readSpecFile(filename) {
  if(!specFiles.has(filename)) throw Error(tr("명세 파일을 먼저 연결하세요."));
  const stat=await fs.stat(filename);
  if(!stat.isFile() || stat.size>10*1024*1024) throw Error(tr("명세는 10MB 이하 파일이어야 합니다."));
  const doc=parseSpec(await fs.readFile(filename,"utf8"));
  return {title:doc.info?.title || "API Collection",requests:operations(doc),baseUrl:serverUrl(doc.servers?.[0]),sourceFile:filename};
}
handle("import-spec", async () => {
  const result=await chooseOpen({properties:["openFile"],filters:[{name:"OpenAPI",extensions:["json","yaml","yml"]}]});
  if(result.canceled) return null;
  specFiles.add(result.filePaths[0]);return readSpecFile(result.filePaths[0]);
});
handle("sync-spec-file", filename => readSpecFile(filename));
handle("sync-spec", async (source, old, auth) => {
  const doc = parseSpec(await readSpecSource(source, auth, fetchText));
  return {
    generated: operations(doc),
    title: doc.info?.title || "API Collection",
    baseUrl: serverUrl(doc.servers?.[0], source),
  };
});
handle("merge-spec", async (old, generated) => synchronize(old, generated));
handle("send", (request, environment, collection, interceptors) =>
  runRequest(request, environment, collection, interceptors || collection?.interceptors || {}),
);
handle("realtime-prepare", (request, environment, collection) =>
  prepareRealtimeRequest(request, environment, collection),
);
handle("network-replay", async (id) => {
  const replay = replayRequests.get(String(id));
  if (!replay) throw Error(tr("이 기록은 앱을 다시 연 뒤에는 재실행할 수 없습니다."));
  return runRequest(
    structuredClone(replay.request),
    structuredClone(replay.environment),
    structuredClone(replay.collection),
    structuredClone(replay.interceptors || replay.scripts || replay.collection?.interceptors || {}),
  );
});
handle("network-history", () => networkEntries);
// What one request answered before, without the bodies: up to 200 of them can be 512 KB each.
handle("response-history", (collectionId, requestId) =>
  networkEntries
    .filter((entry) => entry.source !== "mock-proxy" && entry.collectionId === collectionId && entry.requestId === requestId)
    .map(({ id, at, environmentName, request, response }) => ({
      id, at, environment: environmentName || "", method: request?.method || "",
      status: response?.status || 0, elapsed: response?.elapsed || 0, bytes: response?.bytes || 0,
    })),
);
handle("response-history-get", (id) => {
  const entry = networkEntries.find((item) => item.id === String(id));
  if (!entry) throw Error(tr("Track 기록을 찾을 수 없습니다."));
  return entry.response;
});
handle("mock-candidate", id => {
  if(typeof id !== "string"||id.length>128)throw Error("Invalid Network entry ID");
  const entry=networkEntries.find(item=>item.id===id);
  if(!entry)throw Error("Network entry not found");
  return require("./modules/mock/capture.cjs").captureCandidate(entry);
});
handle("mock-state", () => mockServer.status());
handle("mock-scenario-select", id => mockServer.selectScenario(id));
handle("mock-scenario-acquire", id => mockServer.acquireScenario(id));
handle("mock-scenario-release", token => mockServer.releaseScenario(token));
handle("mock-start", config => mockServer.start(config));
handle("mock-update", config => mockServer.configure(config));
handle("mock-stop", () => mockServer.stop());
handle("mock-preview", (request, rule) => require("./modules/mock/schema.cjs").responseFor(request, rule));
handle("network-clear", async () => {
  networkEntries = [];
  replayRequests.clear();
  if (networkStore) await networkStore.save({ entries: [] });
  return true;
});
handle("cookie-jar", (url) =>
  apiSession.cookies.get(url ? { url: String(url) } : {}),
);
handle("cookie-clear", async () => {
  await apiSession.clearStorageData({ dataTypes: ["cookies"] });
  return true;
});
handle("cancel", () => controller?.abort());
handle("clear-tokens", () => {
  runtime.clear();
  return true;
});
handle("request-file-select", async (slot) => {
  const id = requestFileId(slot);
  const result = await chooseOpen({
    properties: ["openFile"],
    title: tr("요청에 첨부할 파일 선택"),
  });
  if (result.canceled) return null;
  const filename = result.filePaths[0];
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw Error(tr("파일을 선택하세요."));
  if (stat.size > MAX_REQUEST_FILE_BYTES)
    throw Error(tr("첨부 파일은 각각 25MB 이하여야 합니다."));
  const file = {
    path: filename,
    name: path.basename(filename),
    size: stat.size,
    type: requestFileType(filename),
  };
  requestFiles.set(id, file);
  return { name: file.name, size: file.size, type: file.type };
});
handle("request-file-status", (slots) => {
  if (!Array.isArray(slots) || slots.length > 100)
    throw Error(tr("파일 슬롯 목록이 올바르지 않습니다."));
  return Object.fromEntries(
    slots.map((slot) => {
      const id = requestFileId(slot);
      return [id, requestFiles.has(id)];
    }),
  );
});
handle("request-file-release", (slot) => requestFiles.delete(requestFileId(slot)));
handle("env-connect", async () => {
  const result=await chooseOpen({properties:["openFile"],title:tr("환경 파일 연결")});
  if(result.canceled) return null;
  const filename=result.filePaths[0]; environmentFiles.allow(filename);
  const file=await environmentFiles.read(filename);
  return {...file,name:path.basename(filename),values:parseEnv(file.text)};
});
handle("env-read", async filename => {
  const file=await environmentFiles.read(filename);
  return {...file,values:parseEnv(file.text)};
});
handle("env-write", async (filename,text,revision) => {
  const file=await environmentFiles.save(filename,text,revision);
  return {...file,values:parseEnv(file.text)};
});
handle("env-parse", text => parseEnv(text));
handle("import-env", async () => {
  const text = await readChosen([
    { name: "Environment", extensions: ["env", "local", "txt", "*"] },
  ]);
  return text === null ? null : parseEnv(text);
});
handle("open-collection", async () => {
  const text = await readChosen([{ name: "Collection", extensions: ["json"] }]);
  return text === null ? null : parseCollectionFile(text);
});
handle("save-collection", async (value, options) => {
  const r = await whileChoosing(() => dialog.showSaveDialog(win, {
    defaultPath: "collection.json",
    filters: [{ name: "Collection", extensions: ["json"] }],
  }));
  if (r.canceled) return false;
  await fs.writeFile(
    r.filePath,
    JSON.stringify(
      shareCollection(value, sharing(options)),
      null,
      2,
    ) + "\n",
  );
  return true;
});
// Anything but an explicit opt-in leaves credentials out of the shared file.
function sharing(options) {
  return { includeSecrets: options?.includeSecrets === true };
}
require("./modules/git/create-ipc.cjs").registerGitCreation(handle, chooseOpen, gitFor, rememberGitRoot);
handle("git-open", async (id) => {
  const r = await chooseOpen({ properties: ["openDirectory"] });
  if (r.canceled) return null;
  const info = await gitFor(id).open(r.filePaths[0]);
  await rememberGitRoot(id, info.root);
  return info;
});
// Open the folder this collection was connected to before the app restarted.
handle("git-reconnect", async (id) => {
  const root = gitRoots.get(String(id));
  return root ? gitFor(id).open(root) : null;
});
handle("git-status", (id) => gitFor(id).status());
handle("git-save", (value, options) =>
  gitFor(value.id).save(shareCollection(value, sharing(options))),
);
handle("git-diff", (id) => gitFor(id).diff());
handle("git-commit", (id, message) => gitFor(id).commit(message));
require("./modules/git/sync-commit.cjs").registerGitSyncCommit(
  handle, id => git.get(id), (value, options) => shareCollection(value, sharing(options)),
);
handle("workspace-load", async (options) => {
  const value=await workspace.load({ peek: options?.peek === true }) || (process.argv.includes("--smoke-test") ? require("./smoke.cjs").fixture() : null);
  for(const col of value?.collections || []) if(col.sourceFile) specFiles.add(col.sourceFile);
  for(const col of value?.collections || []) for(const env of col.environments || [])
    if(env.file?.path) environmentFiles.allow(env.file.path);
  for(const [id,root] of Object.entries(value?.gitRoots || {}))
    if(typeof root==="string") gitRoots.set(id,root);
  return value;
});
// The page shows the stored workspace now, or an empty one because it could not read it.
handle("workspace-ready", (opened) => {
  if (!opened) workspace.keepOriginal();
  commands.pageReady(opened === true);
});
// `peeked` marks a save by MCP, which reads the file itself (entry.cjs).
handle("workspace-save", async (value, options) => {
  // A page that never read the file holds an empty workspace, and would replace everything.
  if (!commands.loaded && options?.peeked !== true)
    throw Error(tr("저장된 작업을 아직 불러오지 않아서 저장하지 않았어요. 잠시 뒤 다시 저장해 주세요."));
  const ids = new Set((value.collections || []).map((col) => col.id));
  for (const id of gitRoots.keys()) if (!ids.has(id)) gitRoots.delete(id);
  await workspace.save({ ...value, gitRoots: Object.fromEntries(gitRoots) });
  dirty = false;
  win.setDocumentEdited(false);
  return true;
});
// Remember the chosen environment without saving other unsaved edits.
handle("workspace-environment", (collectionId, environmentId) =>
  workspace.patch((value) => {
    value.selectedEnvironments = {
      ...value.selectedEnvironments,
      [String(collectionId)]: String(environmentId),
    };
  }),
);
handle("close-after-save", () => {
  const resume = resumeClose;
  resumeClose = null;
  if (!dirty) resume?.();
});
handle("set-dirty", (value) => {
  dirty = !!value;
  win.setDocumentEdited(dirty);
});
// The page needs its language before it draws anything, so preload.cjs waits for this.
ipcMain.on("language-get", (event) => { event.returnValue = applyLanguage(); });
handle("language-set", (choice) => {
  try {
    languagePreference.save(choice);
  } catch (error) {
    throw Error(tr`언어 설정을 저장하지 못했습니다: ${error.message}`, { cause: error });
  }
  const applied = applyLanguage();
  showMenu();
  return applied;
});
handle("copy", (text) => clipboard.writeText(String(text)));
handle("update-state", () => updater?.getState() || {
  enabled: false,
  state: "disabled",
  currentVersion: app.getVersion(),
  reason: "initializing",
});
handle("update-check", () => updater?.check());
handle("update-install", () => updater?.install());
const commands = createWindowCommands({
  getWindow: () => win,
  // macOS keeps the menu after the window is closed, and shows it before the first one.
  openWindow: () => { if (started) createWindow(); },
  isBlocked: () => choosing > 0,
});
function showMenu() {
  if (process.platform === "darwin")
    Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu("Free Rider", commands.fromMenu)));
}
function createWindow() {
  commands.pageStarted();
  win = new BrowserWindow({
    show: !process.argv.includes("--smoke-test"),
    width: 1440,
    height: 940,
    minWidth: 950,
    minHeight: 650,
    backgroundColor: "#131415",
    titleBarStyle: "hiddenInset",
    // Centred in the 48px bar and the 76px menu of style.css.
    trafficLightPosition: { x: 12, y: 17 },
    title: "Free Rider",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on("close", (event) => {
    if (dirty && !process.argv.includes("--smoke-test")) {
      const answer = dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: [tr("저장하고 닫기"), tr("계속 편집"), tr("저장하지 않고 닫기")],
        defaultId: 0,
        cancelId: 1,
        message: tr("저장하지 않은 변경이 있습니다."),
        detail: tr("저장하지 않고 닫으면 마지막 저장 이후의 변경이 사라집니다."),
      });
      if (answer === 2) {
        // The window is gone after this, so a reopened one starts clean.
        dirty = false;
        return;
      }
      event.preventDefault();
      // The renderer owns the unsaved edits; it saves and then asks us to go on.
      if (answer === 0) {
        resumeClose = quitting ? () => app.quit() : () => win.close();
        win.webContents.send("save-before-close");
      }
      quitting = false;
    }
  });
  // The page refuses to unload while it has unsaved edits (see preload.cjs).
  // Here preventDefault() means "leave anyway".
  win.webContents.on("will-prevent-unload", (event) => {
    if (!dirty) return event.preventDefault(); // Closing was already settled above.
    if (process.argv.includes("--smoke-test")) return;
    const answer = dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: [tr("계속 편집"), tr("저장하지 않고 새로고침")],
      defaultId: 0,
      cancelId: 0,
      message: tr("저장하지 않은 변경이 있습니다."),
      detail: tr("새로고침하면 마지막 저장 이후의 변경이 사라집니다."),
    });
    if (answer !== 1) return;
    dirty = false;
    win.setDocumentEdited(false);
    event.preventDefault();
  });
  win.webContents.on("before-input-event", (event, input) => {
    const shortcut = resolveShortcut(input);
    if (!shortcut) return;
    event.preventDefault(); // The menu does not see the keys either.
    commands.fromKeys(shortcut, input.isAutoRepeat);
  });
  win.webContents.on("did-navigate", commands.pageStarted);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  const currentWindow = win;
  currentWindow.webContents.on("did-finish-load", () => {
    // Renderer listeners are not ready during the first updater.init() broadcast.
    // Replay a fresh snapshot when the page (re)loads.
    if (!currentWindow.isDestroyed() && updater)
      currentWindow.webContents.send("update-status", updater.getState());
  });
  win
    .loadFile(path.join(__dirname, "index.html"))
    .then(async () => {
      if (!process.argv.includes("--smoke-test") || smokeRunning) return;
      smokeRunning = true;
      try {
        const result = await require("./smoke.cjs").run(win);
        console.log(result);
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    })
    .catch((error) => {
      console.error(error);
      if (process.argv.includes("--smoke-test")) app.exit(1);
    });
}
app.whenReady().then(async () => {
  applyLanguage();
  if (process.platform === "darwin") {
    app.setAboutPanelOptions({ applicationName: "Free Rider" });
    showMenu();
  }
  const smokeTest = process.argv.includes("--smoke-test");
  if (smokeTest)
    await require("./smoke.cjs").start();
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  apiSession = session.fromPartition(smokeTest ? "free-rider-api-smoke" : "persist:free-rider-api");
  workspace = new WorkspaceStore(
    smokeTest ? require("./smoke.cjs").workspacePath : path.join(app.getPath("userData"), "workspace.enc"),
    safeStorage,
    { backup: true },
  );
  networkStore = new WorkspaceStore(
    smokeTest
      ? require("./smoke.cjs").workspacePath + ".network"
      : path.join(app.getPath("userData"), "network-history.enc"),
    safeStorage,
  );
  try {
    const stored = await networkStore.load();
    networkEntries = (stored?.entries || [])
      .slice(0, NETWORK_HISTORY_LIMIT)
      .map((entry) => ({ ...entry, replayable: false }));
  } catch (error) {
    console.error("network history load failed", error);
    networkEntries = [];
  }
  // Initialize before loading the renderer: its first update-state IPC call
  // must never see the temporary "initializing" fallback.
  updater = createUpdateController({
    app,
    autoUpdater,
    getWindow: () => win,
    hasDirtyChanges: () => dirty,
    smokeTest,
  });
  updater.init();
  started = true;
  createWindow();
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});
app.on("before-quit", () => {
  quitting = true;
});
app.on("window-all-closed", () => {
  quitting = false;
  mockServer.stop().catch(error => console.error("Mock server stop failed", error));
  runtime.clear();
  requestFiles.clear();
  replayRequests.clear();
  if (process.platform !== "darwin") app.quit();
});
// entry.cjs opens realtime streams with the same login cookies as requests.
// The smoke test presses the menu.
module.exports = { apiSession: () => apiSession, menu: () => macMenu("Free Rider", commands.fromMenu) };
