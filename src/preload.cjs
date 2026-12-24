const { contextBridge, ipcRenderer } = require("electron");
const api = {};
for (const name of [
  "import-spec",
  "sync-spec",
  "sync-spec-file",
  "merge-spec",
  "send",
  "concurrent-plan",
  "concurrent-start",
  "concurrent-current",
  "concurrent-stop",
  "concurrent-item",
  "oauth-status",
  "oauth-obtain",
  "oauth-refresh",
  "oauth-clear",
  "oauth-cancel",
  "network-replay",
  "network-history",
  "response-history",
  "response-history-get",
  "mock-state",
  "mock-scenario-select",
  "mock-scenario-acquire",
  "mock-scenario-release",
  "mock-start",
  "mock-stop",
  "mock-update",
  "mock-preview",
  "mock-candidate",
  "network-clear",
  "cookie-jar",
  "cookie-clear",
  "cookies-kept",
  "cancel",
  "clear-tokens",
  "request-file-select",
  "request-file-status",
  "request-file-release",
  "import-env",
  "env-connect",
  "env-read",
  "env-write",
  "env-parse",
  "open-collection",
  "save-collection",
  "git-open",
  "git-create-parent",
  "git-create",
  "git-reconnect",
  "git-status",
  "git-save",
  "git-diff",
  "git-commit",
  "git-sync-commit",
  "workspace-load",
  "workspace-ready",
  "workspace-save",
  "workspace-revision",
  "workspace-environment",
  "close-after-save",
  "set-dirty",
  "copy",
  "language-set",
  "mcp-state",
  "mcp-toggle",
  "mcp-notice-seen",
  "mcp-answer",
  "mcp-forget",
  "mcp-undo",
  "announcement-list",
  "announcement-open",
  "docs-reference-get",
  "docs-reference-open",
  "realtime-open",
  "realtime-send",
  "realtime-close",
  "update-state",
  "update-check",
  "update-install",
])
  api[name] = (...args) =>
    ipcRenderer.invoke(name, ...args).catch((error) => {
      // Electron puts the channel name in front of the message people read.
      throw Error(
        error.message.replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, ""),
      );
    });
// Reloading the page (Cmd+R) would silently drop unsaved edits. main.cjs asks first.
let unsaved = false;
const setDirty = api["set-dirty"];
api["set-dirty"] = (value) => {
  unsaved = !!value;
  return setDirty(value);
};
window.addEventListener("beforeunload", (event) => {
  if (unsaved) event.preventDefault();
});
api.onShortcut = (callback) => {
  const listener = (_event, key) => callback(key);
  ipcRenderer.on("ui-shortcut", listener);
  return () => ipcRenderer.removeListener("ui-shortcut", listener);
};
api.onSaveBeforeClose = (callback) => {
  const listener = () => callback();
  ipcRenderer.on("save-before-close", listener);
  return () => ipcRenderer.removeListener("save-before-close", listener);
};
api.onUpdateStatus = (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on("update-status", listener);
  return () => ipcRenderer.removeListener("update-status", listener);
};
api.onNetworkEntry = (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on("network-entry", listener);
  return () => ipcRenderer.removeListener("network-entry", listener);
};
api.onConcurrentEvent = (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on("concurrent-event", listener);
  return () => ipcRenderer.removeListener("concurrent-event", listener);
};
api.onOAuthChanged = (callback) => {
  const listener = () => callback();
  ipcRenderer.on("oauth-changed", listener);
  return () => ipcRenderer.removeListener("oauth-changed", listener);
};
api.onMcpChanged = (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on("mcp-changed", listener);
  return () => ipcRenderer.removeListener("mcp-changed", listener);
};
api.onWorkspaceChanged = (callback) => {
  const listener = () => callback();
  ipcRenderer.on("workspace-changed", listener);
  return () => ipcRenderer.removeListener("workspace-changed", listener);
};
api.onRealtimeEvent = (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on("realtime-event", listener);
  return () => ipcRenderer.removeListener("realtime-event", listener);
};
api.language = ipcRenderer.sendSync("language-get");
contextBridge.exposeInMainWorld("client", api);
