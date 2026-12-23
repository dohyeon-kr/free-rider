const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, ipcMain, net, shell } = require("electron");
const { createMcpApp } = require("./modules/mcp/app.cjs");
const {
  loadAnnouncements,
  isAllowedAnnouncementUrl,
} = require("./modules/announcements.cjs");
const {
  loadScriptReference,
  scriptReference,
} = require("./modules/docs-reference.cjs");
const { createRealtimeManager, withCookieJar } = require("./modules/realtime/index.cjs");
const { tr } = require("./i18n.mjs");

const capturedHandlers = new Map();
const registerHandle = ipcMain.handle.bind(ipcMain);
const page = pathToFileURL(path.join(__dirname, "index.html")).href;

// main.cjs already owns the application data/session lifecycle. Capture its
// validated IPC handlers so MCP calls use exactly the same execution paths.
ipcMain.handle = (channel, listener) => {
  capturedHandlers.set(channel, listener);
  return registerHandle(channel, listener);
};
const main = require("./main.cjs");
const { apiSession } = main;
ipcMain.handle = registerHandle;

function appWindow() {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win || win.isDestroyed()) throw Error("Free Rider window is not ready.");
  return win;
}

function rendererEvent() {
  const win = appWindow();
  return {
    sender: win.webContents,
    senderFrame: win.webContents.mainFrame,
  };
}

async function callApp(channel, ...args) {
  const handler = capturedHandlers.get(channel);
  if (!handler) throw Error(`Free Rider handler is unavailable: ${channel}`);
  return handler(rendererEvent(), ...args);
}

const smokeTest = process.argv.includes("--smoke-test");
const pageWindow = () => {
  const win = main.window();
  return win && !win.isDestroyed() ? win : null;
};
const mcp = createMcpApp({
  version: app.getVersion(),
  // The smoke test keeps its own settings and stays off the real port, where
  // the app of the person running it may be answering.
  folder: smokeTest ? path.dirname(require("./smoke.cjs").workspacePath) : app.getPath("userData"),
  port: smokeTest ? 0 : undefined,
  main,
  callApp,
  notify: (state) => pageWindow()?.webContents.send("mcp-changed", state),
  // The page holds the workspace in memory. Without this it would save its old
  // copy over what the agent wrote.
  reload: () => pageWindow()?.webContents.send("workspace-changed"),
  attention() {
    const win = pageWindow();
    if (!win || win.isFocused() || smokeTest) return;
    if (process.platform === "darwin") app.dock?.bounce("informational");
    else win.flashFrame(true);
  },
  fetcher: streamFetch,
});

function validateRenderer(event) {
  if (event.senderFrame?.url !== page) throw Error("Invalid sender");
}

for (const [channel, run] of Object.entries({
  "mcp-state": () => mcp.state(),
  "mcp-toggle": (enabled) => mcp.toggle(enabled === true),
  "mcp-notice-seen": () => mcp.noticeSeen(),
  "mcp-answer": (id, allowed, remember) => mcp.answer(id, allowed, remember),
  "mcp-forget": () => mcp.forget(),
  "mcp-undo": (id) => mcp.undo(id),
}))
  registerHandle(channel, async (event, ...args) => {
    validateRenderer(event);
    return run(...args);
  });
// Start once the page is there: tools need it, and a slow or failing start
// must not hold the window back.
app.once("browser-window-created", (_event, win) =>
  win.webContents.once("did-finish-load", () =>
    mcp.launch().catch((error) => console.error("MCP server start failed", error))));

const ANNOUNCEMENT_CACHE_MS = 5 * 60 * 1000;
let announcementCache = { at: 0, items: [] };

registerHandle("announcement-list", async (event) => {
  validateRenderer(event);
  if (announcementCache.at && Date.now() - announcementCache.at < ANNOUNCEMENT_CACHE_MS)
    return announcementCache.items;
  const items = await loadAnnouncements((url, options) => net.fetch(url, options));
  announcementCache = { at: Date.now(), items };
  return items;
});

registerHandle("announcement-open", async (event, url) => {
  validateRenderer(event);
  if (!isAllowedAnnouncementUrl(url)) throw Error(tr("허용되지 않은 공지 링크입니다."));
  await shell.openExternal(String(url));
  return true;
});

const DOC_REFERENCE_CACHE_MS = 5 * 60 * 1000;
let docReferenceCache = { at: 0, source: "", value: null };

registerHandle("docs-reference-get", async (event) => {
  validateRenderer(event);
  const { source } = scriptReference(); // Differs by language.
  if (
    docReferenceCache.source === source &&
    Date.now() - docReferenceCache.at < DOC_REFERENCE_CACHE_MS
  )
    return docReferenceCache.value;
  const value = await loadScriptReference((url, options) => net.fetch(url, options));
  docReferenceCache = { at: Date.now(), source, value };
  return value;
});

registerHandle("docs-reference-open", async (event) => {
  validateRenderer(event);
  await shell.openExternal(scriptReference().page);
  return true;
});

async function streamFetch(url, options) {
  // Chromium replaces a typed Cookie header with the cookie jar, so join them here.
  const headers = await withCookieJar(options.headers, () => apiSession().cookies.get({ url }));
  return apiSession().fetch(url, headers
    ? { ...options, headers, credentials: "omit" }
    : { ...options, credentials: "include" });
}
const realtime = createRealtimeManager({
  emit(value) {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed()) win.webContents.send("realtime-event", value);
  },
  fetcher: streamFetch,
});

registerHandle("realtime-open", async (event, config) => {
  validateRenderer(event);
  let prepared = config || {};
  if (prepared.request) {
    const resolved = await callApp(
      "realtime-prepare",
      prepared.request,
      prepared.environment,
      prepared.collection,
    );
    prepared = {
      ...prepared,
      url: resolved.url,
      // Browser-compatible WebSocket transport cannot attach custom headers yet.
      headers: prepared.kind === "sse" ? resolved.headers : {},
    };
    delete prepared.request;
    delete prepared.environment;
    delete prepared.collection;
  }
  return realtime.open(prepared);
});
registerHandle("realtime-send", async (event, id, data) => {
  validateRenderer(event);
  return realtime.send(id, data);
});
registerHandle("realtime-close", async (event, id) => {
  validateRenderer(event);
  return realtime.close(id);
});

// Not before-quit: the user may still choose to keep editing.
app.on("will-quit", () => {
  realtime.closeAll();
  mcp.stop().catch((error) => console.error("MCP server shutdown failed", error));
});
