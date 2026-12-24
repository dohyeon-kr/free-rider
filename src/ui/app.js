import { changeLanguage, languageChoice } from "./page-language.js";
import "./lucide-icons.js";
import { createGitRepositoryDialog } from "./git-create.js";
import { hasSyncChanges, offerSyncCommit } from "./git-sync-commit.mjs";
import { methodPicker } from "./method-picker.js";
import { isOff, offVariablesUsed, setOff } from "../modules/env/active.mjs";
import { preview, applyReview, syncSummary, showSyncSummary } from "../modules/sync/review.mjs";
import { reviewView } from "./sync-review.js";
import { locale, tr } from "../i18n.mjs";
import { emptyStart } from "./empty-start.js";
import { closeMenus, openMenu, placeUnder } from "./menu.js";
import { headerList, numberedLines, statusLine } from "./response-parts.js";
const syncReviews = new Map();
import { specAuthEditor } from "./spec-auth.js";
import { mockServerView, focusMockEndpoint } from "./mock-server.js";
import { checkProblem, ensureEndpointMockRule, previewProblem } from "./mock-rules.mjs";
import { mockServerConfig, mockUpstreamSetting } from "./mock-upstream.mjs";
import { prepareCapturedRule, applyCapturedRule, matchRequest } from "./mock-capture.mjs";
import { routeRideThroughMockProxy, resolveRideUpstream } from "./ride-proxy.mjs";
import { SpecAuthSession } from "./spec-auth-state.mjs";
const specAuths = new SpecAuthSession();
import {
  rides,
  activeRide,
  createRide,
  renameRide,
  removeRide,
  selectRide,
  insertRideStep,
  removeRideStep,
  moveRideStep,
  executionSteps,
} from "./run-plan.mjs";
import { RequestDrafts } from "./drafts.mjs";
const drafts = new RequestDrafts();
import { RequestHistory, undoesRequestEdit } from "./request-history.mjs";
const requestHistory = new RequestHistory();
import { isCurl, parseCurl } from "../modules/curl/index.mjs";
import { $, el, button, icon, input, select, textarea, field, table } from "./dom.js";
import { action, modal, showError, status } from "./dialog.js";
import { isHeld, onHold, saveInTurn, setSaver, takeTurn, whenFree } from "./saving.mjs";
import { commitSaved, mergeChanged, unsavedCollections } from "./save-commit.mjs";
import { mergeObject, mergeSaved } from "./merge-saved.mjs";
import { shareNotice } from "./share-notice.mjs";
import { folderContents, movedPath, parentPath, removeFolder } from "./folders.mjs";
import { binaryType } from "./response-text.mjs";
import { formatJson } from "../modules/runner/json-text.mjs";
import { readyToSend } from "../modules/runner/ready.mjs";
import { mcpSetting } from "./mcp-control.js";
import {
  openApiBadge,
  parameterSchemaView,
  requestBodySchemaView,
  responseSchemaView,
} from "./openapi-schema.js";
import {
  collection,
  request,
  normalize,
  rowList,
  requestTypeLabel,
  bodyTypes,
  copyName,
  DEFAULT_BASE_URL,
} from "./model.js";
import {
  collapseEntireTree,
  expandEntireTree,
  isTreeFullyCollapsed,
} from "./tree-collapse.mjs";
import { moveItem, nextTabIndex, numberedTabIndex } from "./tab-actions.mjs";
import { repeats, resolveShortcut, shortcutGroups, shortcutKeys, shortcutLabel, withKeys } from "../shortcut-keys.mjs";
import { addResponse, environmentPrint, onlyReads, requestPrint } from "./response-log.mjs";
import { compareView, entryLabel } from "./response-compare.js";
import { closeFind, findBar, findStep, isFinding, openFind } from "./response-find.js";
import { concurrentView, focusConcurrent, isConcurrentOpen, openConcurrent, stopConcurrent, takeOverConcurrent } from "./concurrent.js";
import { closeQuickFind, openQuickFind, quickFindOpen, rememberRecent, runQuickFind } from "./quick-find.js";
import { changeAuthType, oauthFields, oauthToken } from "./oauth.js";
const api = window.client;
// Until the stored workspace is on the screen there is nothing to save, send or change.
let ready = false, heldFocus = null;
onHold((held) => {
  if (held) heldFocus = document.activeElement;
  for (const node of document.body.children) node.inert = held || !ready;
  if (!held && document.activeElement === document.body && heldFocus?.isConnected) heldFocus.focus();
});
for (const node of document.body.children) node.inert = true;
let state = {
    collections: [collection("My API Collection")],
    activeCollection: null,
    tabs: [],
    activeTab: null,
    selectedEnvironments: {},
    layout: "vertical",
  },
  dirty = new Set(),
  savedCollections = new Map(),
  savedSelection = {},
  collapsed = new Set(),
  responses = new Map(),
  executionLogs = new Map(),
  history = [],
  busy = false,
  // The one request sent from its own tab; empty while a Ride is running.
  sending = null,
  stopRun = false,
  rideManualStop = false,
  rideStepResults = new Map(),
  rideSummaries = new Map(),
  gitInfo = new Map(),
  gitErrors = new Map(),
  subtabs = new Map(),
  realtimeSessions = new Map(),
  realtimeById = new Map(),
  recentlyClosedTabs = [],
  // Which two responses the Compare tab shows, and what a request answered before the app was opened.
  compared = new Map(),
  earlier = new Map();
const key = (t) => `${t.cid}|${t.kind}|${t.id || ""}`;
const c = () =>
  state.collections.find((c) => c.id === state.activeCollection) ||
  state.collections[0];
const active = () => state.tabs.find((t) => key(t) === state.activeTab);
const env = (col) =>
  col.environments.find((e) => e.id === state.selectedEnvironments[col.id]) ||
  col.environments.find((e) => e.id === col.defaultEnvironment) ||
  col.environments[0];
function selectEnvironment(col, id) {
  state.selectedEnvironments[col.id] = id;
  // Kept across restarts without counting as an unsaved edit.
  api["workspace-environment"]?.(col.id, id).catch((e) => status(e.message));
}
function requestHistoryGroup() {
  const node = document.activeElement;
  const isTextControl =
    node?.tagName === "TEXTAREA" ||
    (node?.tagName === "INPUT" &&
      !["checkbox", "radio", "button", "submit", "file"].includes(node.type));
  const root = isTextControl ? node.closest?.("[data-view='request']") : null;
  if (!root) return null;
  const controls = [...root.querySelectorAll("input, textarea")];
  const index = controls.indexOf(node);
  return index < 0 ? null : `${node.tagName}:${node.type || ""}:${index}`;
}
function recordRequestHistory(col) {
  const tab = active();
  if (!tab || tab.kind !== "request" || tab.cid !== col.id) return false;
  const saved = col.requests.find((item) => item.id === tab.id);
  if (!saved) return false;
  const draft = drafts.get(col.id, saved);
  return requestHistory.record(col.id, saved.id, draft, {
    group: requestHistoryGroup(),
  });
}
function mark(col = c(), { history: trackHistory = true } = {}) {
  if (trackHistory) recordRequestHistory(col);
  dirty.add(col.id);
  api["set-dirty"](true).catch((e) => status(e.message));
  renderTabs();
}
// Mock server settings live outside the collection but are saved with it.
const savedForm = (col, from = state) => JSON.stringify([col, from.mockServer]);
function rememberSaved(from = state) {
  savedCollections = new Map(from.collections.map((col) => [col.id, savedForm(col, from)]));
  savedSelection = structuredClone(from.selectedEnvironments || {});
}
// Discarding or undoing the last edit leaves nothing to save.
function refreshDirty(col) {
  if (
    savedCollections.get(col.id) === savedForm(col) &&
    !col.requests.some((r) => drafts.changed(col.id, r))
  )
    dirty.delete(col.id);
  api["set-dirty"](dirty.size > 0).catch((e) => status(e.message));
  renderTabs();
}
function open(kind, id = null, col = c()) {
  state.activeCollection = col.id;
  const t = { cid: col.id, kind, id };
  if (!state.tabs.some((x) => key(x) === key(t))) state.tabs.push(t);
  state.activeTab = key(t);
  render();
}
function closeTab(t) {
  const col = state.collections.find(c => c.id === t.cid);
  const request = col?.requests.find(r => r.id === t.id);
  if (t.kind === "request" && request && drafts.changed(t.cid, request)) {
    modal(tr("요청 변경 저장"), el("div", {},
      el("p", { text: tr`${request.name}의 변경 내용을 저장할까요?` }),
      button(tr("버리고 닫기"), () => {
        drafts.discard(t.cid, t.id);
        $("dialog").close();
        refreshDirty(col);
        finishCloseTab(t);
      }, { id: "discardRequest", class: "danger" })
    ), async () => {
      await persist(t);
      if (drafts.changed(t.cid, request)) return; // Edited while it was saved.
      drafts.discard(t.cid, t.id);
      finishCloseTab(t);
    }, tr("저장하고 닫기"));
    return;
  }
  if (t.kind === "request") drafts.discard(t.cid, t.id);
  finishCloseTab(t);
}
function finishCloseTab(t) {
  const i = state.tabs.findIndex((x) => key(x) === key(t));
  if (i < 0) return;
  if (t.kind === "request") requestHistory.discard(t.cid, t.id);
  recentlyClosedTabs.push({ tab: { ...t }, index: i });
  if (recentlyClosedTabs.length > 20) recentlyClosedTabs.shift();
  state.tabs.splice(i, 1);
  if (state.activeTab === key(t)) {
    const next = state.tabs[Math.min(i, state.tabs.length - 1)];
    if (next) {
      state.activeTab = key(next);
      state.activeCollection = next.cid;
    } else {
      state.activeTab = null;
    }
  }
  render();
}
function activateTab(tab) {
  if (!tab) return;
  state.activeTab = key(tab);
  state.activeCollection = tab.cid;
  render();
}
function selectTab(index) {
  if (index >= 0 && index < state.tabs.length) activateTab(state.tabs[index]);
}
function cycleTab(direction) {
  const currentIndex = state.tabs.findIndex((tab) => key(tab) === state.activeTab);
  selectTab(nextTabIndex(state.tabs.length, currentIndex, direction));
}
function reopenClosedTab() {
  while (recentlyClosedTabs.length) {
    const { tab, index } = recentlyClosedTabs.pop();
    const col = state.collections.find((item) => item.id === tab.cid);
    if (!col || (tab.kind === "request" && !col.requests.some((request) => request.id === tab.id)))
      continue;
    if (state.tabs.some((item) => key(item) === key(tab))) continue;
    state.tabs.splice(Math.min(index, state.tabs.length), 0, tab);
    activateTab(tab);
    return;
  }
  status(tr("다시 열 탭이 없습니다."));
}
function requireName(value) {
  if (!value.trim()) throw Error(tr("이름을 입력하세요."));
  return value.trim();
}
function askName(title, initial, fn) {
  let value = initial;
  modal(
    title,
    field(
      tr("이름"),
      input(value, (v) => (value = v), { id: "dialogName", required: true }),
    ),
    () => fn(requireName(value)),
    initial ? tr("저장") : tr("만들기"),
  );
}
function newRequest(group = "") {
  const col = c();
  if (!col) {
    $("newCollection").click();
    return;
  }
  let name = "";
  let type = "http";
  const options = [
    ["http", "HTTP", tr("REST API처럼 한 번 보내고 한 번 받아요.")],
    ["sse", "SSE", tr("서버가 보내는 이벤트를 이어서 받아요.")],
    ["websocket", "WebSocket", tr("연결해 두고 메시지를 주고받아요.")],
  ];
  const typeDescription = el("span", {
    id: "dialogRequestTypeDescription",
    class: "request-type-description",
    text: options[0][2],
  });
  const typeSelect = select(
    type,
    options.map(([value, title]) => [value, title]),
    (value) => {
      type = value;
      typeDescription.textContent =
        options.find(([candidate]) => candidate === value)?.[2] || "";
    },
    {
      id: "dialogRequestType",
      "aria-describedby": "dialogRequestTypeDescription",
    },
  );
  modal(
    tr("새 요청"),
    el(
      "div",
      { class: "new-request-form" },
      field(
        tr("종류"),
        el("div", { class: "request-type-select" }, typeSelect, typeDescription),
      ),
      field(
        tr("이름"),
        input(name, (value) => (name = value), {
          id: "dialogName",
          required: true,
          placeholder: tr("예: 사용자 목록"),
        }),
      ),
    ),
    () => {
      const r = request(group, type);
      r.name = requireName(name);
      col.requests.push(r);
      mark(col);
      open("request", r.id, col);
    },
    tr("만들기"),
  );
}
function collectionMenu(col, anchor) {
  state.activeCollection = col.id;
  openMenu(col.title, [
    button(tr("새 요청"), () => {
      state.activeCollection = col.id;
      newRequest();
    }),
    button(tr("새 폴더"), () => newFolder(col)),
    button(tr("이름 변경"), () =>
      askName(tr("컬렉션 이름 변경"), col.title, (name) => {
        col.title = name;
        mark(col);
        render();
      }),
    ),
    button("Interceptors", () => open("scripts", null, col)),
    button("OpenAPI", () => open("spec", null, col)),
    button("Ride", () => open("runner", null, col)),
    button("Mock Server", () => open("mock", null, col)),
    button(tr("컬렉션 내보내기"), () => exportCollection(col)),
    button(tr("컬렉션 삭제"), () =>
      window.dispatchEvent(new CustomEvent("free-rider:delete-collection", { detail: { id: col.id, title: col.title } })),
    { class: "danger" }),
  ], anchor);
}
function newFolder(col, parent = "") {
  askName(tr("새 폴더"), "", (name) => {
    const path = parent ? parent + "/" + name : name;
    if (col.folders.some((f) => f.path === path))
      throw Error(tr("같은 이름의 폴더가 있습니다."));
    col.folders.push({
      path,
      vars: [],
      headers: [],
      authConfig: { type: "inherit" },
    });
    mark(col);
    open("folder", path, col);
  });
}
function folderMenu(col, path, anchor) {
  openMenu(path, [
    button(tr("새 요청"), () => {
      state.activeCollection = col.id;
      newRequest(path);
    }),
    button(tr("새 폴더"), () => newFolder(col, path)),
    button(tr("폴더 설정"), () => open("folder", path, col)),
    button(tr("폴더 삭제"), () => deleteFolder(col, path), { class: "danger" }),
  ], anchor);
}
function deleteFolder(col, path) {
  const { requests, folders } = folderContents(col, path);
  const parent = parentPath(path);
  const contents = requests.length && folders.length
    ? tr`요청 ${requests.length}개와 하위 폴더 ${folders.length}개`
    : requests.length ? tr`요청 ${requests.length}개`
    : folders.length ? tr`하위 폴더 ${folders.length}개` : "";
  modal(
    tr("폴더 삭제"),
    el("div", {},
      el("p", { text: tr`${path} 폴더를 삭제할까요?` }),
      contents
        ? el("p", { text: parent
          ? tr`안에 있는 ${contents}는 지우지 않고 ${parent} 폴더로 옮깁니다.`
          : tr`안에 있는 ${contents}는 지우지 않고 컬렉션 맨 위로 옮깁니다.` })
        : null,
      el("p", { class: "hint", text: tr("이 폴더에 설정한 변수, 헤더, 인증은 함께 사라집니다.") }),
    ),
    () => {
      removeFolder(col, path, requests.map((r) => drafts.peek(col.id, r.id)));
      requests.forEach((r) => requestHistory.discard(col.id, r.id));
      const current = active();
      state.tabs = state.tabs.filter(
        (t) => !(t.cid === col.id && t.kind === "folder" && t.id === path),
      );
      for (const t of state.tabs)
        if (t.cid === col.id && t.kind === "folder") t.id = movedPath(path, t.id);
      state.activeTab = state.tabs.includes(current) ? key(current) : null;
      mark(col);
      if (state.activeTab) render();
      else open("overview", null, col);
      status(tr`${path} 폴더를 삭제했습니다.`);
    },
    tr("삭제"),
  );
}
function updateTreeCollapseControl(search = "") {
  const control = $("toggleTreeCollapse");
  if (!control) return;
  const fullyCollapsed = isTreeFullyCollapsed(state.collections, collapsed);
  const label = fullyCollapsed ? tr("모두 펼치기") : tr("모두 접기");
  control.replaceChildren(icon(fullyCollapsed ? "chevrons-up-down" : "chevrons-down-up"));
  control.disabled = !state.collections.length || Boolean(search);
  control.title = search ? tr("검색을 지운 뒤 모두 접기/펼치기를 사용할 수 있습니다.") : label;
  control.setAttribute("aria-label", control.title);
}

function renderTree() {
  const root = $("tree"),
    search = $("search").value.toLowerCase();
  root.replaceChildren();
  updateTreeCollapseControl(search);
  for (const col of state.collections) {
    const match = (r) =>
      `${r.name} ${r.url} ${r.method || ""} ${r.type || "http"} ${r.group}`
        .toLowerCase()
        .includes(search);
    // Show what the open tab shows, not the last saved name or method.
    const matches = col.requests
      .map((r) => drafts.peek(col.id, r.id) || r)
      .filter(match);
    if (search && !matches.length && !col.title.toLowerCase().includes(search))
      continue;
    const shut = collapsed.has(col.id) && !search;
    const shown = active()?.kind === "overview" && active().cid === col.id;
    const row = el("div", { class: "tree-row collection-row" + (shown ? " selected" : "") });
    row.append(
      button(
        "",
        () => {
          collapsed.has(col.id)
            ? collapsed.delete(col.id)
            : collapsed.add(col.id);
          renderTree();
        },
        { class: "arrow", "data-lucide": "chevron-right", "aria-label": col.title, "aria-expanded": String(!shut) },
      ),
      button(col.title, () => open("overview", null, col), {
        class: "tree-label",
        "aria-current": String(shown),
      }),
      button("", (event) => collectionMenu(col, event.currentTarget), {
        "data-lucide": "ellipsis",
        class: "more",
        title: tr("컬렉션 메뉴"),
        "aria-label": tr`${col.title} 메뉴`,
      }),
    );
    root.append(row);
    if (shut) continue;
    const tree = { children: new Map(), requests: [] };
    function folder(path) {
      let n = tree;
      for (const part of path.split("/").filter(Boolean)) {
        if (!n.children.has(part))
          n.children.set(part, { children: new Map(), requests: [] });
        n = n.children.get(part);
      }
      return n;
    }
    for (const f of col.folders) if (!search) folder(f.path);
    for (const r of matches) folder(r.group || "").requests.push(r);
    function draw(n, path = "", depth = 1) {
      for (const [name, child] of n.children) {
        const p = path ? path + "/" + name : name,
          id = col.id + ":" + p,
          closed = collapsed.has(id) && !search;
        const r = el("div", { class: "tree-row folder-row" });
        r.style.paddingLeft = depth * 14 + "px";
        r.append(
          button(
            "",
            () => {
              collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
              renderTree();
            },
            { class: "arrow", "data-lucide": "chevron-right", "aria-label": name, "aria-expanded": String(!closed) },
          ),
          button(
            name,
            () => {
              collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
              renderTree();
            },
            { class: "tree-label" },
          ),
          button("", (event) => folderMenu(col, p, event.currentTarget), {
            "data-lucide": "ellipsis",
            class: "more",
            title: tr("폴더 메뉴"),
            "aria-label": tr`${name} 폴더 메뉴`,
          }),
        );
        root.append(r);
        if (!closed) draw(child, p, depth + 1);
      }
      for (const req of n.requests) {
        const opened = active()?.id === req.id && active()?.cid === col.id;
        const r = el("div", { class: "tree-row" + (opened ? " selected" : "") });
        r.style.paddingLeft = depth * 14 + 12 + "px";
        const b = button("", () => open("request", req.id, col), {
          class: "tree-label",
          title: req.url,
          "aria-current": String(opened),
        });
        b.append(...[
          requestBadge(req),
          el("span", { class: "tree-name", text: req.name }),
          req.removed
            ? el("span", { class: "removed", role: "img", "data-lucide": "triangle-alert", title: tr("명세에서 삭제됨") })
            : null,
        ].filter(Boolean));
        r.append(b);
        root.append(r);
      }
    }
    draw(tree);
  }
  if (!root.children.length)
    root.append(el("p", {
      class: "tree-empty",
      text: search ? tr("다른 이름이나 주소로 찾아보세요.") : tr("컬렉션을 만들면 여기에 보여요."),
    }));
}
function requestBadge(r) {
  const type = r?.type || "http";
  const tone =
    type === "sse" ? "SSE" : type === "websocket" ? "WS" : r?.method || "GET";
  return el("span", {
    class: "method " + tone,
    text: requestTypeLabel(r || { type: "http", method: "HTTP" }),
  });
}

function tabTitle(t) {
  const col = state.collections.find((c) => c.id === t.cid);
  if (t.kind === "request")
    return openRequest(t)?.name || "Request";
  if (t.kind === "overview") return col.title;
  const title = {
    environments: tr("환경변수"),
    spec: "OpenAPI",
    runner: "Ride",
    mock: "Mock Server",
    git: "Git",
    scripts: "Interceptors",
    folder: t.id,
  }[t.kind];
  // The same kind of tab can be open for several collections.
  return new Set(state.tabs.map((item) => item.cid)).size > 1 ? title + " · " + col.title : title;
}
function openRequest(t) {
  const col = state.collections.find((c) => c.id === t.cid);
  return drafts.peek(t.cid, t.id) || col?.requests.find((r) => r.id === t.id);
}
const TAB_ICONS = {
  overview: "hexagon", environments: "sliders-horizontal", spec: "braces", runner: "play",
  mock: "server", git: "git-branch", scripts: "code", folder: "folder",
};
let draggedTabKey = null;

function workTabElement(tabKey) {
  return [...document.querySelectorAll("#workTabs .work-tab")].find(
    (node) => node.dataset.tabKey === tabKey,
  );
}

function clearTabDropIndicators(root = $("workTabs")) {
  root
    ?.querySelectorAll(".work-tab")
    .forEach((node) =>
      node.classList.remove("dragging", "drop-before", "drop-after"),
    );
}

function autoScrollWorkTabs(root, clientX) {
  const rect = root.getBoundingClientRect();
  const edge = 40;
  const step = 24;
  if (clientX < rect.left + edge) root.scrollLeft -= step;
  else if (clientX > rect.right - edge) root.scrollLeft += step;
}

function moveTabByOffset(tabKey, offset) {
  const fromIndex = state.tabs.findIndex((tab) => key(tab) === tabKey);
  if (fromIndex < 0) return false;
  const toIndex = Math.max(
    0,
    Math.min(state.tabs.length - 1, fromIndex + offset),
  );
  if (toIndex === fromIndex) return false;
  state.tabs = moveItem(state.tabs, fromIndex, toIndex);
  renderTabs();
  return true;
}

function moveTabRelative(sourceKey, targetKey, after) {
  const fromIndex = state.tabs.findIndex((tab) => key(tab) === sourceKey);
  const targetIndex = state.tabs.findIndex((tab) => key(tab) === targetKey);
  if (fromIndex < 0 || targetIndex < 0 || fromIndex === targetIndex) return false;

  let toIndex = targetIndex + (after ? 1 : 0);
  if (fromIndex < toIndex) toIndex -= 1;
  if (toIndex === fromIndex) return false;

  state.tabs = moveItem(state.tabs, fromIndex, toIndex);
  renderTabs();
  return true;
}

let shownTab = null;
function renderTabs() {
  const root = $("workTabs");
  root.replaceChildren(); // Reading the layout from here on would lose the scroll position.
  for (const t of state.tabs) {
    const col = state.collections.find((c) => c.id === t.cid);
    if (!col) continue;
    const tab = el("div", {
      class: "work-tab " + (key(t) === state.activeTab ? "active" : ""),
      role: "tab",
      tabIndex: 0,
      title: tabTitle(t),
      draggable: true,
      "data-tab-key": key(t),
      "aria-selected": key(t) === state.activeTab,
      onDragstart: (e) => {
        draggedTabKey = key(t);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggedTabKey);
        tab.classList.add("dragging");
      },
      onDragover: (e) => {
        if (!draggedTabKey || draggedTabKey === key(t)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        autoScrollWorkTabs(root, e.clientX);
        root
          .querySelectorAll(".work-tab")
          .forEach((node) => node.classList.remove("drop-before", "drop-after"));
        const rect = tab.getBoundingClientRect();
        tab.classList.add(
          e.clientX > rect.left + rect.width / 2 ? "drop-after" : "drop-before",
        );
      },
      onDrop: (e) => {
        if (!draggedTabKey) return;
        e.preventDefault();
        const rect = tab.getBoundingClientRect();
        const after = e.clientX > rect.left + rect.width / 2;
        const sourceKey =
          e.dataTransfer.getData("text/plain") || draggedTabKey;
        moveTabRelative(sourceKey, key(t), after);
        draggedTabKey = null;
        clearTabDropIndicators(root);
      },
      onDragend: () => {
        draggedTabKey = null;
        clearTabDropIndicators(root);
      },
      onTabmove: (e) => {
        const direction = Number(e.detail?.direction) || 0;
        if (direction) moveTabByOffset(key(t), direction);
      },
      onClick: () => {
        state.activeTab = key(t);
        state.activeCollection = t.cid;
        render();
      },
      onKeydown: (e) => {
        if (
          e.altKey &&
          e.shiftKey &&
          ["ArrowLeft", "ArrowRight"].includes(e.key)
        ) {
          e.preventDefault();
          const moved = moveTabByOffset(
            key(t),
            e.key === "ArrowLeft" ? -1 : 1,
          );
          if (moved) queueMicrotask(() => workTabElement(key(t))?.focus());
          return;
        }
        if (e.key === "Enter") {
          state.activeTab = key(t);
          state.activeCollection = t.cid;
          render();
        }
      },
    });
    tab.append(
      t.kind === "request" ? requestBadge(openRequest(t)) : icon(TAB_ICONS[t.kind]),
      el("span", { class: "label", text: tabTitle(t) }),
    );
    if (t.kind === "request" ? col.requests.some(r => r.id === t.id && drafts.changed(t.cid, r)) : dirty.has(t.cid))
      tab.append(
        el("span", {
          class: "dirty-dot",
          role: "img",
          title: tr("저장하지 않은 변경"),
        }),
      );
    tab.append(
      button(
        "",
        (e) => {
          e.stopPropagation();
          closeTab(t);
        },
        { class: "close", "data-lucide": "x", title: withKeys(tr("탭 닫기"), "close-tab"), "aria-label": tr`${tabTitle(t)} 탭 닫기` },
      ),
    );
    root.append(tab);
  }
  root.append(
    button("", () => c() ? newRequest() : $("newCollection").click(), {
      class: "new-request-tab",
      "data-lucide": "plus",
      title: c() ? withKeys(tr("새 요청"), "new-request") : tr("새 컬렉션"),
      "aria-label": c() ? tr("새 요청 탭 추가") : tr("새 컬렉션 만들기"),
    }),
  );
  // Only when another tab opens, so typing never moves tabs someone scrolled to.
  if (shownTab !== state.activeTab) root.querySelector(".work-tab.active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  shownTab = state.activeTab;
}
let renderedTab = null;
// Replacing the view would otherwise drop the keyboard back to the page.
function viewFocus() {
  const node = document.activeElement,
    view = $("view");
  if (!node || node === view || !view.contains(node)) return null;
  return {
    id: node.id,
    name: controlName(node),
    index: controlsNamed(view, controlName(node)).indexOf(node),
    start: typeof node.selectionStart === "number" ? node.selectionStart : null,
    end: typeof node.selectionEnd === "number" ? node.selectionEnd : null,
    top: node.scrollTop,
  };
}
const controlName = (node) =>
  [
    node.tagName,
    node.dataset.tab || "",
    node.getAttribute("aria-label") || "",
    node.getAttribute("placeholder") || "",
    node.tagName === "BUTTON" ? node.textContent : "",
  ].join("|");
const controlsNamed = (root, name) =>
  [...root.querySelectorAll("input, textarea, select, button")].filter(
    (node) => controlName(node) === name,
  );
function restoreViewFocus(focus) {
  const view = $("view");
  if (!focus || view.contains(document.activeElement)) return;
  const node =
    (focus.id && view.querySelector("#" + CSS.escape(focus.id))) ||
    controlsNamed(view, focus.name)[focus.index];
  if (!node || node.disabled) return;
  node.focus();
  node.scrollTop = focus.top;
  if (focus.start === null || typeof node.setSelectionRange !== "function") return;
  try {
    node.setSelectionRange(focus.start, focus.end);
  } catch {}
}
function render() {
  const focus = renderedTab === state.activeTab ? viewFocus() : null;
  drawView();
  renderedTab = state.activeTab;
  restoreViewFocus(focus);
}
// A response leaves the request half alone: typing, scroll and size stay.
function renderResponse(col, r) {
  const view = document.querySelector("[data-view='request']"),
    pane = view?.querySelector(".response-pane"),
    send = $("sendRequest"),
    tab = active();
  if (!pane || !send || tab?.kind !== "request" || tab.cid !== col.id || tab.id !== r.id)
    return render();
  const focus = viewFocus();
  pane.replaceWith(responseView(col, r));
  send.replaceWith(sendButton(col, r));
  restoreViewFocus(focus);
}
const RAIL = {
  environments: "envButton", runner: "runnerButton", mock: "mockButton",
  git: "gitButton", spec: "specButton", scripts: "scriptsButton",
};
// Everything without its own place in the menu belongs to "requests".
function renderRail() {
  const current = RAIL[active()?.kind] || "navRequests";
  for (const id of ["navRequests", ...Object.values(RAIL)])
    if (id === current) $(id).setAttribute("aria-current", "page");
    else $(id).removeAttribute("aria-current");
}
// Back to the request that was open last, or to the list when there is none.
let lastRequest = null;
function showRequests() {
  window.dispatchEvent(new Event("free-rider:show-sidebar"));
  const requests = state.tabs.filter((tab) => tab.kind === "request");
  const tab = requests.find((item) => key(item) === lastRequest) || requests[0];
  if (tab) activateTab(tab);
  else $("search").focus();
}
function drawView() {
    const opened = active();
    if (opened?.kind === "request") lastRequest = state.activeTab;
    if (opened) rememberRecent(opened.kind === "runner" && c()?.activeRideId ? `${opened.cid}|ride|${c().activeRideId}` : state.activeTab);
    renderTree();
    renderTabs();
    renderRail();
    const col = c();
    for (const id of [
      "collectionHome",
      "collectionSwitch",
      "newRequest",
      "envButton",
      "specButton",
      "gitButton",
      "runnerButton",
      "mockButton",
      "scriptsButton",
      "exportActiveCollection",
    ]) {
      const control = $(id);
      if (control) control.disabled = !col;
    }
    $("activeTitle").textContent = col?.title || tr("컬렉션을 골라요");
    const es = $("environmentSelect");
    if (!col) {
      es.replaceChildren();
      es.hidden = true;
      $("branchStatus").textContent = "";
      state.activeCollection = null;
      state.activeTab = null;
      $("view").replaceChildren(
        emptyStart({ blank: startBlankCollection, openapi: startOpenApiCollection, file: importCollection }),
      );
      return;
    }
    es.hidden = false;
    es.replaceChildren(
      ...col.environments.map((e) => el("option", { value: e.id, text: e.name })),
    );
    es.value = env(col).id;
    $("branchStatus").textContent = gitInfo.get(col.id)?.branch || "";
    const t = active();
    if (!t) {
      $("view").replaceChildren(
        el(
          "div",
          { class: "empty-start" },
          el("h1", { text: tr("요청을 골라 시작해요") }),
          el("p", { class: "muted", text: tr("왼쪽 목록에서 요청을 고르거나 컬렉션 개요를 열어요.") }),
          button(tr("컬렉션 개요 열기"), () => open("overview")),
        ),
      );
      return;
    }
    const view = {
    overview: () => overview(col),
    request: () =>
      requestView(
        col,
        col.requests.find((r) => r.id === t.id),
      ),
    environments: () => environments(col),
    spec: () => specView(col),
    runner: () => runnerView(col),
    mock: () => mockServerView(col, { state, mark, render, status, modal }),
    git: () => gitView(col),
    scripts: () => scriptsView(col),
    folder: () => folderView(col, t.id),
  }[t.kind];
  $("view").replaceChildren(view());
}
function tabs(names, selected, onSelect) {
  return el(
    "div",
    { class: "subtabs" },
    names.map(([id, label]) =>
      button(label, () => onSelect(id), {
        class: id === selected ? "active" : "",
        "aria-current": String(id === selected),
        "data-tab": id,
      }),
    ),
  );
}
function overview(col) {
  const current = subtabs.get(col.id + "overview") || "overview";
  const root = el("div", { class: "view-inner", "data-view": "overview" });
  root.append(
    tabs(
      [
        ["overview", tr("개요")],
        ["headers", "Headers"],
        ["vars", "Vars"],
        ["auth", "Auth"],
        ["presets", tr("기본 환경")],
      ],
      current,
      (id) => {
        subtabs.set(col.id + "overview", id);
        render();
      },
    ),
  );
  if (current === "headers" || current === "vars") {
    root.append(
      el("h2", {
        text:
          current === "headers" ? tr("컬렉션 헤더") : tr("컬렉션 변수"),
      }),
      el("p", {
        class: "muted",
        text: tr("이 컬렉션의 모든 요청에 적용됩니다. 요청에 같은 이름이 있으면 요청의 값을 씁니다."),
      }),
      kv(col, current, col),
    );
    return root;
  }
  if (current === "auth") {
    root.append(
      el("h2", { text: tr("컬렉션 인증") }),
      authEditor(col, col, false),
    );
    return root;
  }
  if (current === "presets") {
    root.append(
      el("h2", { text: tr("기본 환경") }),
      field(
        tr("처음 열 때 쓸 환경"),
        select(
          col.defaultEnvironment || col.environments[0].id,
          col.environments.map((e) => [e.id, e.name]),
          (v) => {
            col.defaultEnvironment = v;
            mark(col);
          },
        ),
      ),
      el("p", {
        class: "muted",
        text: tr("최근에 고른 환경이 없을 때 사용합니다."),
      }),
    );
    return root;
  }
  const left = el("div", {}, el("h1", { text: col.title }));
  const items = [
    [
      "folder",
      tr("저장 위치"),
      gitInfo.get(col.id)?.root || tr("이 컴퓨터의 워크스페이스"),
      tr("Git 저장소 연결"),
      () => open("git"),
    ],
    [
      "save",
      tr("저장 상태"),
      dirty.has(col.id) ? tr("저장하지 않은 변경이 있습니다") : tr("모든 변경을 저장했습니다"),
      tr("워크스페이스 저장"),
      save,
    ],
    [
      "sliders-horizontal",
      tr("환경변수"),
      tr`환경 ${col.environments.length}개`,
      tr("환경변수 설정"),
      () => open("environments"),
    ],
    [
      "list",
      tr("요청"),
      tr`요청 ${col.requests.length}개`,
      tr("Ride로 순서대로 실행"),
      () => open("runner"),
    ],
    [
      "file-down",
      tr("공유"),
      tr("요청과 변수 이름을 파일로 내보내 팀과 나눕니다"),
      tr("컬렉션 내보내기"),
      () => exportCollection(col),
    ],
    [
      "code",
      "Interceptors",
      col.interceptors?.enabled
        ? tr("이 컬렉션에서 켜져 있습니다")
        : tr("꺼져 있습니다"),
      tr("Interceptors 설정"),
      () => open("scripts", null, col),
    ],
    [
      "braces",
      "OpenAPI",
      col.source || tr("연결한 명세가 없습니다"),
      tr("명세 가져오기·동기화"),
      () => open("spec"),
    ],
  ];
  for (const [icon, title, desc, link, fn] of items)
    left.append(
      el(
        "div",
        { class: "overview-item" },
        el("div", { class: "overview-icon", "data-lucide": icon }),
        el(
          "div",
          {},
          el("h3", { text: title }),
          el("p", { text: desc }),
          button(link, () => action(fn), { class: "text-button" }),
        ),
      ),
    );
  const docs = el(
    "div",
    { class: "documentation" },
    el("h2", { text: tr("문서") }),
    el("p", {
      text:
        col.description ||
        tr("팀이 매일 쓰는 요청 옆에 API 설명을 함께 적어 두세요."),
    }),
    el("h3", { text: tr("시작하기") }),
    el(
      "ul",
      {},
      [
        tr("OpenAPI 명세를 파일이나 URL로 가져오거나 요청을 직접 만듭니다."),
        tr("환경변수에 baseUrl과 인증 값을 넣습니다."),
        tr("URL, 헤더, 인증, 본문에서 {{변수}}로 씁니다."),
      ].map((text) => el("li", { text })),
    ),
    el("h3", { text: tr("인증과 실행 순서") }),
    el(
      "ul",
      {},
      [
        tr("컬렉션이나 폴더에 인증을 설정하면 요청이 그대로 따릅니다."),
        tr("요청의 Vars 탭에서 응답 값을 변수로 꺼냅니다."),
        tr("Ride에서 로그인 다음에 보호된 요청이 실행되도록 순서를 정합니다."),
      ].map((text) => el("li", { text })),
    ),
    el("h3", { text: tr("함께 쓰기") }),
    el("p", {
      text: tr("OpenAPI를 다시 동기화해도 직접 고친 요청 값은 남습니다. 변경은 컬렉션을 내보내거나 Git 화면에서 커밋해 공유합니다."),
    }),
    button(
      tr("문서 편집"),
      () => {
        let value = col.description || "";
        modal(
          tr("컬렉션 문서"),
          textarea(value, (v) => (value = v), {
            class: "collection-description",
            "aria-label": tr("컬렉션 문서"),
          }),
          () => {
            col.description = value;
            mark(col);
            render();
          },
        );
      },
      { class: "text-button" },
    ),
  );
  root.append(el("div", { class: "overview-grid" }, left, docs));
  return root;
}
const columns = [
  { key: "key", label: "Name" },
  { key: "value", label: "Value" },
];
function kv(target, prop, col) {
  const existingRows = rowList(target[prop]);
  return table(existingRows, columns, (rows) => {
    target[prop] = rows;
    mark(col);
  });
}
function authEditor(target, col, inherit = true) {
  const value = target.authConfig || {
    type: target.auth === true ? "bearer" : inherit ? "inherit" : "none",
    token: "{{token}}",
  };
  const wrap = el("div");
  const options = [
    ...(inherit ? [["inherit", tr("상위 설정 따르기")]] : []),
    ["none", tr("인증 없음")],
    ["bearer", "Bearer Token"],
    ["basic", "Basic Auth"],
    ["oauth2", "OAuth 2.0"],
  ];
  wrap.append(
    field(
      tr("인증 방식"),
      select(
        value.type,
        options,
        (v) => {
          target.authConfig = changeAuthType(target, value, v);
          mark(col);
          render();
        },
        { id: "authType" },
      ),
    ),
  );
  function authField(label, key, placeholder, type = "text") {
    wrap.append(
      field(
        label,
        input(
          value[key] || "",
          (v) => {
            target.authConfig = { ...value, [key]: v };
            value[key] = v;
            mark(col);
          },
          { placeholder, type },
        ),
      ),
    );
  }
  if (value.type === "inherit")
    wrap.append(
      el("p", {
        class: "muted",
        text: tr("가장 가까운 폴더나 컬렉션의 인증을 사용합니다."),
      }),
    );
  if (value.type === "bearer")
    authField("Token", "token", "{{token}}", "password");
  if (value.type === "basic") {
    authField("Username", "username", "{{username}}");
    authField("Password", "password", "{{password}}", "password");
  }
  // The state and its buttons come first: they matter after the settings are done.
  if (value.type === "oauth2")
    wrap.append(oauthFields(value, (key, next, redraw) => {
      value[key] = next;
      target.authConfig = { ...value };
      mark(col);
      if (redraw) render();
    }));
  if (["oauth2", "inherit"].includes(value.type)) {
    // What the login belongs to, without the requests around it. Requests of an
    // OpenAPI document have a path too, so that does not tell a folder.
    const { id, title, vars, headers, folders, authConfig } = col;
    const request = target === col ? { authConfig: { type: "inherit" } } : col.folders?.includes(target) ? { group: target.path, authConfig: { type: "inherit" } } : target;
    const token = oauthToken(() => structuredClone({ request: { ...request }, environment: env(col), collection: { id, title, vars, headers, folders, authConfig: target === col ? target.authConfig : authConfig } }), value);
    wrap.addEventListener("change", () => token.draw());
    if (value.type === "oauth2") wrap.children[0].after(token.element);
    else wrap.append(token.element);
  }
  return wrap;
}
function folderView(col, path) {
  let f = col.folders.find((f) => f.path === path);
  if (!f) {
    f = { path, headers: [], vars: [], authConfig: { type: "inherit" } };
    col.folders.push(f);
  }
  const current = subtabs.get(col.id + path) || "overview",
    root = el("div", { class: "view-inner" });
  root.append(
    tabs(
      [
        ["overview", tr("개요")],
        ["headers", "Headers"],
        ["vars", "Vars"],
        ["auth", "Auth"],
      ],
      current,
      (id) => {
        subtabs.set(col.id + path, id);
        render();
      },
    ),
    el("h2", { text: path }),
  );
  if (current === "auth") root.append(authEditor(f, col));
  else if (["vars", "headers"].includes(current))
    root.append(kv(f, current, col));
  else
    root.append(
      el("p", {
        class: "muted",
        text: tr("여기서 설정한 헤더, 변수, 인증은 이 폴더의 요청과 하위 폴더에 적용됩니다."),
      }),
      button(tr("새 요청"), () => newRequest(path)),
      button(tr("이름 변경"), () =>
        askName(tr("폴더 이름 변경"), path, (name) => {
          if (col.folders.some((x) => x !== f && x.path === name))
            throw Error(tr("같은 이름의 폴더가 있습니다."));
          for (const x of col.folders)
            if (x.path === path || x.path.startsWith(path + "/"))
              x.path = name + x.path.slice(path.length);
          for (const saved of col.requests)
            // An open request has a draft that would restore the old folder on save.
            for (const r of [saved, drafts.peek(col.id, saved.id)])
              if (r && (r.group === path || r.group?.startsWith(path + "/"))) {
                r.group = name + r.group.slice(path.length);
                requestHistory.discard(col.id, r.id);
              }
          for (const t of state.tabs)
            if (t.cid === col.id && t.kind === "folder" && t.id === path)
              t.id = name;
          mark(col);
          open("folder", name, col);
        }),
      ),
      button(tr("삭제"), () => deleteFolder(col, path), { class: "danger" }),
    );
  return root;
}
function realtimeKey(col, r) {
  return col.id + ":" + r.id;
}

function realtimeState(col, r) {
  const key = realtimeKey(col, r);
  let value = realtimeSessions.get(key);
  if (!value || value.kind !== r.type) {
    value = {
      key,
      kind: r.type,
      id: null,
      status: "idle",
      connected: false,
      events: [],
      paused: false,
      message: "",
      startedAt: 0,
    };
    realtimeSessions.set(key, value);
  }
  return value;
}

function realtimeStatusLabel(session) {
  return {
    idle: tr("대기"),
    connecting: tr("연결 중"),
    open: tr("연결됨"),
    reconnecting: tr("재연결 중"),
    error: tr("오류"),
    closed: tr("종료"),
  }[session.status] || session.status;
}

function realtimeEventElement(event, kind) {
  const item = el("li", {
    class: "realtime-request-event type-" + event.type,
  });
  const direction =
    event.type === "sent" ? "arrow-up" : event.type === "message" ? "arrow-down" : "dot";
  const label =
    kind === "sse" && event.type === "message" && event.event
      ? event.event
      : event.type;
  item.append(
    el(
      "div",
      { class: "realtime-request-event-meta" },
      el("time", {
        text: new Date(event.at || Date.now()).toLocaleTimeString(locale()),
      }),
      el("span", { class: "realtime-direction", "data-lucide": direction }),
      el("span", { class: "realtime-event-type", text: label }),
      event.bytes
        ? el("span", {
            class: "realtime-event-bytes",
            text: Number(event.bytes).toLocaleString(locale()) + " B",
          })
        : null,
    ),
  );
  let body = "";
  if (event.type === "message" || event.type === "sent") {
    body = String(event.data ?? "");
    if (!event.binary) {
      try {
        body = formatJson(body);
      } catch {}
    } else {
      body = "[binary · base64]\n" + body;
    }
  } else if (event.type === "error") {
    body = event.message || tr("연결 오류");
  } else if (event.type === "open") {
    body = event.status
      ? "HTTP " + event.status
      : event.protocol
        ? "protocol " + event.protocol
        : tr("연결됨");
  } else if (event.type === "reconnecting") {
    body = tr`${event.retry || 3000}ms 후 다시 연결`;
  } else if (event.type === "closed") {
    // The error row above already says why.
    body = event.clean === false
      ? tr("연결 종료")
      : { "stream ended": tr("서버가 스트림을 끝냈습니다."), "client close": tr("연결을 끊었습니다.") }[event.reason] ||
        event.reason || tr("연결 종료");
  }
  if (body) item.append(el("pre", { text: body }));
  return item;
}

function realtimeRoot(key) {
  return [...document.querySelectorAll("[data-realtime-key]")].find(
    (node) => node.dataset.realtimeKey === key,
  );
}

function realtimeEmptyText(session, kind) {
  if (session.paused) return "";
  if (session.id) return tr("아직 도착한 내용이 없어요.");
  return kind === "sse"
    ? tr("연결을 누르면 서버가 보낸 이벤트가 여기에 쌓여요.")
    : tr("연결을 누르면 주고받은 메시지가 여기에 쌓여요.");
}
function refreshRealtimeDom(key, event = null) {
  const session = realtimeSessions.get(key);
  const root = realtimeRoot(key);
  if (!session || !root) return;
  const stateNode = root.querySelector("[data-role='realtime-state']");
  const connectButton = root.querySelector("[data-role='realtime-connect']");
  const sendButton = root.querySelector("[data-role='realtime-send']");
  const countNode = root.querySelector("[data-role='realtime-count']");
  const list = root.querySelector("[data-role='realtime-log']");
  const emptyNode = root.querySelector("[data-role='realtime-empty']");
  if (emptyNode) emptyNode.textContent = realtimeEmptyText(session, session.kind);
  if (stateNode) {
    stateNode.textContent = realtimeStatusLabel(session);
    stateNode.className =
      "realtime-request-state " +
      (session.connected
        ? "ok"
        : ["connecting", "reconnecting"].includes(session.status)
          ? "pending"
          : session.status === "error"
            ? "error"
            : "idle");
  }
  if (connectButton) {
    connectButton.textContent = session.id ? tr("연결 끊기") : tr("연결");
    connectButton.classList.toggle("primary", !session.id);
  }
  if (sendButton) sendButton.disabled = !session.connected;
  if (countNode) {
    const count = session.events.filter((item) =>
      ["message", "sent"].includes(item.type),
    ).length;
    countNode.textContent =
      count.toLocaleString(locale()) +
      (session.kind === "sse" ? " events" : " messages");
  }
  if (event && list && !session.paused) {
    list.append(realtimeEventElement(event, session.kind));
    while (list.children.length > 300) list.firstElementChild?.remove();
    list.scrollTop = list.scrollHeight;
  }
}

api.onRealtimeEvent?.((event) => {
  const key = realtimeById.get(event.id);
  if (!key) return;
  const session = realtimeSessions.get(key);
  if (!session) return;
  session.events.push(event);
  session.events = session.events.slice(-300);
  if (event.type === "open") {
    session.status = "open";
    session.connected = true;
    session.startedAt ||= event.at || Date.now();
  } else if (event.type === "connecting" || event.type === "reconnecting") {
    session.status = event.type;
    session.connected = false;
  } else if (event.type === "error") {
    session.status = "error";
  } else if (event.type === "closed") {
    session.status = event.clean === false ? "error" : "closed";
    session.connected = false;
    session.id = null;
    realtimeById.delete(event.id);
  }
  refreshRealtimeDom(key, event);
});

async function toggleRealtimeConnection(col, r) {
  const session = realtimeState(col, r);
  if (session.id) {
    const id = session.id;
    await api["realtime-close"](id);
    realtimeById.delete(id);
    session.id = null;
    session.connected = false;
    session.status = "closed";
    refreshRealtimeDom(session.key);
    return;
  }
  session.status = "connecting";
  session.connected = false;
  refreshRealtimeDom(session.key);
  try {
    const result = await api["realtime-open"]({
      kind: r.type,
      request: structuredClone(r),
      environment: structuredClone(env(col)),
      collection: structuredClone(col),
      protocols: r.type === "websocket" ? r.websocket?.protocols || [] : [],
      autoReconnect:
        r.type === "sse"
          ? r.sse?.autoReconnect !== false
          : r.websocket?.autoReconnect !== false,
    });
    session.id = result.id;
    session.status = "connecting";
    realtimeById.set(result.id, session.key);
    refreshRealtimeDom(session.key);
    status(tr`${r.name} 연결을 시작했어요.`);
  } catch (error) {
    const event = {
      type: "error",
      at: Date.now(),
      message: error.message,
    };
    session.status = "error";
    session.events.push(event);
    refreshRealtimeDom(session.key, event);
    throw error;
  }
}

async function sendRealtimeMessage(col, r) {
  const session = realtimeState(col, r);
  if (!session.id || !session.connected)
    throw Error(tr("WebSocket 연결이 열려 있지 않습니다."));
  await api["realtime-send"](session.id, session.message);
  session.message = "";
  const composer = realtimeRoot(session.key)?.querySelector(
    "[data-role='realtime-message']",
  );
  if (composer) composer.value = "";
}

// The name is already in the tab and the list, so here it is only for screen readers.
function requestHeading(col, r, ...actions) {
  const save = button("", () => saveRequest({ cid: col.id, kind: "request", id: r.id }), {
    class: "request-save quiet",
    title: withKeys(tr("현재 요청 저장"), "save-request"),
    "aria-label": tr("현재 요청 저장"),
  });
  save.append(icon("save"), el("span", { text: tr("저장") }));
  return el(
    "div",
    { class: "request-heading" },
    el("span", { class: "request-place", text: col.title + " / " + (r.group || "Requests") }),
    el("strong", { class: "visually-hidden", role: "heading", "aria-level": "1", text: r.name }),
    openApiBadge(r),
    r.removed ? el("span", { class: "pill", text: tr("명세에서 삭제됨") }) : null,
    el(
      "div",
      { class: "request-heading-actions" },
      actions,
      save,
      button("", (event) => requestMenu(col, r, event.currentTarget), {
        "data-lucide": "ellipsis",
        class: "request-menu icon-button",
        title: tr("요청 메뉴"),
        "aria-label": tr("요청 메뉴"),
      }),
    ),
  );
}

function realtimeRequestView(col, r) {
  const id = col.id + r.id;
  const current = subtabs.get(id) || "params";
  const session = realtimeState(col, r);
  const root = el("div", {
    class: "request-view realtime-request-view",
    "data-view": "request",
    "data-realtime-key": session.key,
  });
  root.append(
    requestHeading(col, r),
    el(
      "div",
      { class: "urlbar realtime-urlbar" },
      el("span", {
        class: "realtime-url-kind",
        text: r.type === "sse" ? "SSE" : "WS",
      }),
      input(
        r.url,
        (value) => {
          r.url = value;
          mark(col);
        },
        {
          id: "requestUrl",
          spellcheck: false,
          placeholder:
            r.type === "sse"
              ? "https://api.example.com/events"
              : "wss://api.example.com/socket",
        },
      ),
      el("span", {
        class: "realtime-request-state idle",
        "data-role": "realtime-state",
        text: realtimeStatusLabel(session),
      }),
      button(
        session.id ? tr("연결 끊기") : tr("연결"),
        () => action(() => toggleRealtimeConnection(col, r)),
        {
          class: session.id ? "realtime-connect" : "realtime-connect primary",
          "data-role": "realtime-connect",
          title: withKeys(tr("연결 전환"), "send-request"),
        },
      ),
    ),
  );

  const pane = el("div", { class: "request-pane realtime-config-pane" });
  const realtimeTabs =
    r.type === "sse"
      ? [
          ["params", "Params"],
          ["headers", "Headers"],
          ["auth", "Auth"],
          ["vars", "Vars"],
          ["settings", "Settings"],
          ["docs", "Docs"],
        ]
      : [
          ["params", "Params"],
          ["protocols", "Protocols"],
          ["vars", "Vars"],
          ["settings", "Settings"],
          ["docs", "Docs"],
        ];
  pane.append(
    tabs(realtimeTabs, current, (value) => {
      subtabs.set(id, value);
      render();
    }),
  );

  const content = el("div", {
    class: "request-content realtime-config-content",
  });
  if (current === "params") content.append(kv(r, "query", col));
  if (current === "headers") {
    content.append(
      kv(r, "headers", col),
      el("p", {
        class: "hint",
        text: tr("컬렉션·폴더 헤더와 인증 설정을 상속한 뒤 SSE 연결에 적용합니다."),
      }),
    );
  }
  if (current === "auth") content.append(authEditor(r, col));
  if (current === "vars") {
    content.append(
      kv(r, "vars", col),
      el("p", {
        class: "hint",
        text: tr("환경변수와 함께 URL·쿼리·헤더·인증 값의 {{variables}}를 해석합니다."),
      }),
    );
  }
  if (current === "protocols") {
    const protocols = r.websocket?.protocols || [];
    content.append(
      field(
        "WebSocket Subprotocols",
        input(
          protocols.join(", "),
          (value) => {
            r.websocket ||= {
              protocols: [],
              autoReconnect: true,
              messages: [],
            };
            r.websocket.protocols = value
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean);
            mark(col);
          },
          { placeholder: "graphql-ws, chat" },
        ),
      ),
      el("p", {
        class: "hint",
        text: tr("현재 WebSocket transport는 사용자 정의 handshake 헤더를 지원하지 않습니다. 인증이 필요하면 쿼리 파라미터나 subprotocol을 사용하세요."),
      }),
    );
  }
  if (current === "settings") {
    const config = r.type === "sse" ? r.sse : r.websocket;
    content.append(
      el(
        "label",
        { class: "realtime-setting" },
        el("input", {
          type: "checkbox",
          checked: config?.autoReconnect !== false,
          onChange: (event) => {
            if (r.type === "sse") {
              r.sse ||= {};
              r.sse.autoReconnect = event.target.checked;
            } else {
              r.websocket ||= { protocols: [], messages: [] };
              r.websocket.autoReconnect = event.target.checked;
            }
            mark(col);
          },
        }),
        " " + tr("자동 재연결"),
      ),
      el("p", {
        class: "hint",
        text:
          r.type === "sse"
            ? tr("서버가 retry 값을 보내면 해당 재연결 간격을 우선합니다.")
            : tr("비정상 종료 시 저장된 연결 설정으로 다시 연결합니다."),
      }),
    );
  }
  if (current === "docs") {
    content.append(
      textarea(
        r.description,
        (value) => {
          r.description = value;
          mark(col);
        },
        {
          "aria-label": tr("요청 문서"),
          placeholder: tr("이 실시간 요청의 용도와 이벤트 계약을 기록하세요…"),
        },
      ),
    );
  }
  pane.append(content);

  const log = el("ol", {
    class: "realtime-request-log",
    "data-role": "realtime-log",
    "aria-live": "polite",
  });
  log.append(
    ...session.events.map((event) => realtimeEventElement(event, r.type)),
  );
  const dashboard = el(
    "section",
    { class: "realtime-request-dashboard" },
    el(
      "div",
      { class: "realtime-dashboard-toolbar" },
      el("strong", {
        text: r.type === "sse" ? "Event Stream" : "Message Timeline",
      }),
      el("span", {
        class: "realtime-count",
        "data-role": "realtime-count",
        text:
          session.events
            .filter((event) => ["message", "sent"].includes(event.type))
            .length.toLocaleString(locale()) +
          (r.type === "sse" ? " events" : " messages"),
      }),
      button(
        session.paused ? tr("이어보기") : tr("일시정지"),
        () => {
          session.paused = !session.paused;
          render();
        },
        { class: "text-button" },
      ),
      button(
        tr("비우기"),
        () => {
          session.events = [];
          render();
        },
        { class: "text-button" },
      ),
    ),
    log,
    el("p", { class: "empty-response", "data-role": "realtime-empty", text: realtimeEmptyText(session, r.type) }),
  );

  if (r.type === "websocket") {
    dashboard.append(
      el(
        "div",
        { class: "realtime-composer" },
        textarea(
          session.message,
          (value) => {
            session.message = value;
          },
          {
            rows: 4,
            "data-role": "realtime-message",
            "aria-label": tr("WebSocket 메시지"),
            placeholder: '{ "type": "subscribe" }',
          },
        ),
        button(
          tr("보내기"),
          () => action(() => sendRealtimeMessage(col, r)),
          {
            class: "primary",
            disabled: !session.connected,
            "data-role": "realtime-send",
            title: withKeys(tr("메시지 보내기"), "send-request"),
          },
        ),
      ),
    );
  }

  root.append(
    el("div", { class: "realtime-request-layout" }, pane, dashboard),
  );
  return root;
}

async function quickMockRequest(col,requestDraft) {
  const target=col.requests.find(item=>item.id===requestDraft.id);
  if(!target)throw Error(tr("Mock 대상 요청을 찾을 수 없습니다."));
  // Keep the API operation and Mock route in sync if the user has an
  // unsaved method or URL edit. Save the request, not unrelated tabs.
  if(drafts.changed(col.id,target)){
    await persist({cid:col.id,kind:"request",id:target.id});
    if(!drafts.changed(col.id,target)) drafts.discard(col.id,target.id);
  }
  const {method,path,created}=ensureEndpointMockRule(col,target);
  mark(col,{history:false});
  let note="";
  const running=await api["mock-state"]().catch(()=>null);
  if(running?.enabled && running.collectionId===col.id){
    try {
      await api["mock-update"](mockServerConfig(state,col));
    }catch(error){note=tr` · 실행 서버 반영 실패: ${error.message}`;}
  }
  focusMockEndpoint(col.id,method,path);
  open("mock",null,col);
  status((created
    ? tr("Mock 규칙을 만들었습니다. 변경사항을 저장하세요.")
    : tr("Mock 규칙을 열었습니다. 변경사항을 저장하세요."))+note);
}

const cancelSending = () => action(() => {
  sending.cancelled = true;
  return api.cancel();
});
function sendButton(col, r) {
  const mine = sending?.id === col.id + r.id;
  return button(
    mine ? "Cancel" : "Send",
    () =>
      mine
        ? cancelSending()
        : sendRequest(col, r),
    {
      id: "sendRequest",
      class: "primary",
      disabled: busy && !mine,
      title: mine
        ? withKeys(tr("보내기 취소"), "cancel-request")
        : busy
          ? (sending ? tr("다른 요청이 끝난 뒤 보낼 수 있습니다.") : tr("Ride가 끝난 뒤 보낼 수 있습니다."))
          : withKeys(tr("요청 보내기"), "send-request"),
    },
  );
}
function requestView(col, r) {
  if (!r) return el("p", { text: tr("삭제된 요청입니다.") });
  r = drafts.get(col.id, r);
  requestHistory.ensure(col.id, r.id, r);
  if ((r.type || "http") !== "http") return realtimeRequestView(col, r);
  const id = col.id + r.id,
    current = subtabs.get(id) || "params";
  if (isConcurrentOpen(id)) return concurrentView({
    id, request: r, place: col.title + " / " + (r.group || "Requests"), environmentName: env(col).name,
    close: () => { render(); document.querySelector(".request-concurrent-button")?.focus(); },
    config: () => ({ request: readyToSend(drafts.get(col.id, r)), environment: structuredClone(env(col)), collection: structuredClone(col), interceptors: structuredClone(col.interceptors || {}) }),
  });
  const root = el("div", { class: "request-view", "data-view": "request" });
  root.append(requestHeading(col, r, button(tr("동시 요청"), () => { openConcurrent(id, r.method); render(); focusConcurrent(id); }, {
    class: "request-concurrent-button quiet",
    title: tr("이 요청을 여러 개 동시에 보내서 중복 처리와 속도를 봐요"),
  }), button("Mock", () => action(() => quickMockRequest(col, r)), {
    class: "request-mock-button quiet",
    title: tr("이 엔드포인트의 Mock 규칙을 만들거나 편집"),
    "aria-label": tr("현재 엔드포인트 Mocking"),
  })));
  const urlbar = el(
    "div",
    { class: "urlbar" },
    methodPicker(r.method, (v) => {
      r.method = v;
      mark(col);
      renderTree();
    }),
    input(
      r.url,
      (v) => {
        r.url = v;
        mark(col);
      },
      {
        id: "requestUrl", placeholder: tr("URL을 입력하거나 cURL을 붙여넣으세요"),
        onPaste: (event) => {
          const text = event.clipboardData?.getData("text/plain") || "";
          if (!isCurl(text)) return;
          event.preventDefault();
          action(() => {
            const imported = parseCurl(text);
            Object.assign(r, imported);
            subtabs.set(id, imported.bodyType === "none" ? "headers" : "body");
            responses.delete(id);
            mark(col);
            render();
            status(tr("cURL을 가져왔습니다. 요청 설정을 확인하고 Send를 누르세요."));
          });
        },
      },
    ),
    sendButton(col, r),
  );
  root.append(urlbar);
  const pane = el("div", { class: "request-pane" });
  pane.append(
    tabs(
      [
        ["params", "Params"],
        ["headers", "Headers"],
        ["body", "Body"],
        ["auth", "Auth"],
        ["vars", "Vars"],
        ["docs", "Docs"],
      ],
      current,
      (v) => {
        subtabs.set(id, v);
        render();
      },
    ),
  );
  const content = el("div", { class: "request-content" });
  if (current === "params") {
    const schema = parameterSchemaView(r, ["path", "query", "cookie"]);
    content.append(kv(r, "query", col));
    if (schema) content.append(schema);
  }
  if (current === "headers") {
    const schema = parameterSchemaView(r, "header");
    content.append(kv(r, "headers", col));
    if (rowList(col.headers).length)
      content.append(
        el("p", {
          class: "hint",
          text: tr("컬렉션과 폴더의 헤더도 함께 보내요. 이름이 같으면 요청의 헤더를 써요."),
        }),
      );
    if (schema) content.append(schema);
  }
  if (current === "body") {
    const schema = requestBodySchemaView(r);
    content.append(
      el(
        "div",
        { class: "body-toolbar" },
        select(
          r.bodyType || "json",
          // multipart-body.js appends and manages the Multipart option itself.
          bodyTypes().filter(([value]) => value !== "multipart"),
          (v) => {
            r.bodyType = v;
            mark(col);
            render();
          },
          { "aria-label": tr("본문 형식") },
        ),
        r.bodyType === "form-urlencoded"
          ? null
          : button(
              tr("JSON 정리"),
              () =>
                action(() => {
                  try {
                    r.body = formatJson(r.body);
                  } catch (e) {
                    throw Error(tr`JSON 문법 오류가 있어 정리하지 못했습니다. ${e.message}`);
                  }
                  mark(col);
                  render();
                }),
              { class: "text-button" },
            ),
      ),
    );
    if (r.bodyType === "form-urlencoded")
      content.append(
        el("p", {
          class: "hint form-urlencoded-hint",
          text: tr("application/x-www-form-urlencoded · 값은 그대로 입력하세요. 보낼 때 URL 인코딩하고, Content-Type 헤더를 직접 넣지 않았다면 자동으로 붙여요."),
        }),
        kv(r, "form", col),
      );
    else if (r.bodyType !== "none")
      content.append(
        textarea(
          r.body,
          (v) => {
            r.body = v;
            mark(col);
          },
          { "aria-label": "Request body" },
        ),
      );
    if (schema) content.append(schema);
  }
  if (current === "auth") content.append(authEditor(r, col));
  if (current === "vars") {
    content.append(
      el("h3", { text: tr("요청 변수") }),
      kv(r, "vars", col),
      el("h3", { text: tr("응답에서 변수로 꺼내기") }),
      el("p", {
        class: "hint",
        text: tr("응답 JSON의 값을 변수에 담아 다음 요청에서 씁니다. 예: token ← data.accessToken"),
      }),
    );
    const rows = Object.entries(r.extract || {}).map(([key, value]) => ({
      key,
      value,
      enabled: true,
    }));
    content.append(
      table(
        rows,
        [
          { key: "key", label: tr("변수 이름") },
          { key: "value", label: tr("응답 JSON 경로") },
        ],
        (rows) => {
          r.extract = Object.fromEntries(
            rows
              .filter((x) => x.key)
              .map((x) => [x.key, x.value]),
          );
          mark(col);
        },
        { toggles: false },
      ),
    );
  }
  if (current === "docs")
    content.append(
      textarea(
        r.description,
        (v) => {
          r.description = v;
          mark(col);
        },
        {
          "aria-label": tr("요청 문서"),
          placeholder: tr("이 요청의 용도와 주의할 점을 적어 두세요…"),
        },
      ),
    );
  pane.append(content);
  const responsePane = responseView(col, r),
    split = el("div", { class: "request-split " + state.layout }, pane),
    divider = el("div", {
      class: "split-resizer",
      role: "separator",
      tabIndex: 0,
      "aria-label": tr("요청과 응답 크기 조절"),
    });
  split.append(divider, responsePane);
  divider.onpointerdown = (e) => {
    divider.setPointerCapture(e.pointerId);
    const rect = split.getBoundingClientRect();
    divider.onpointermove = (move) => {
      const pct =
        getComputedStyle(split).flexDirection === "column"
          ? (move.clientY - rect.top) / rect.height
          : (move.clientX - rect.left) / rect.width;
      pane.style.flex = "0 0 " + Math.max(20, Math.min(80, pct * 100)) + "%";
    };
    divider.onpointerup = () => (divider.onpointermove = null);
  };
  divider.onkeydown = (e) => {
    if (["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      pane.style.flex =
        "0 0 " + (["ArrowUp", "ArrowLeft"].includes(e.key) ? 40 : 60) + "%";
    }
  };
  root.append(split);
  return root;
}
// Saving, syncing or discarding replaces the draft, so a menu or dialog left open asks for it again.
function requestNow(col, id) {
  const saved = col.requests.find((r) => r.id === id);
  if (!saved) throw Error(tr("삭제된 요청입니다."));
  return drafts.get(col.id, saved);
}
function renameRequest(col, id) {
  askName(tr("요청 이름 변경"), requestNow(col, id).name, (name) => {
    requestNow(col, id).name = name;
    mark(col);
    render();
  });
}
function duplicateRequest(col, id) {
  const copy = structuredClone(requestNow(col, id));
  copy.id = crypto.randomUUID();
  copy.name = copyName(copy.name, col.requests);
  copy.manual = true;
  delete copy.baseline;
  col.requests.push(copy);
  mark(col);
  open("request", copy.id, col);
}
function requestMenu(col, { id, name: title }, anchor) {
  openMenu(title, [
    button(tr("이름 변경"), () => renameRequest(col, id), { title: withKeys(tr("요청 이름 변경"), "rename-request") }),
    button(tr("복제"), () => duplicateRequest(col, id), { title: withKeys(tr("요청 복제"), "duplicate-request") }),
    button(tr("폴더로 이동"), () => {
      let value = requestNow(col, id).group || "";
      modal(
        tr("요청 이동"),
        field(
          tr("폴더 경로 (비우면 컬렉션 맨 위)"),
          input(value, (v) => (value = v), { placeholder: tr("예: 회원/로그인") }),
        ),
        () => {
          requestNow(col, id).group = value.trim();
          mark(col);
          render();
        },
        tr("이동"),
      );
    }),
    button(
      tr("삭제"),
      () => {
        const r = requestNow(col, id);
        modal(
          tr("요청 삭제"),
          el("p", { text: tr`${r.name} 요청을 컬렉션에서 삭제할까요?` }),
          () => {
            const realtime = realtimeSessions.get(realtimeKey(col, r));
            if (realtime?.id)
              api["realtime-close"](realtime.id).catch(() => {});
            if (realtime?.id) realtimeById.delete(realtime.id);
            realtimeSessions.delete(realtimeKey(col, r));
            col.requests = col.requests.filter((x) => x.id !== r.id);
            drafts.discard(col.id, r.id);
            requestHistory.discard(col.id, r.id);
            state.tabs = state.tabs.filter(
              (t) => !(t.cid === col.id && t.id === r.id),
            );
            mark(col);
            open("overview", null, col);
          },
          tr("삭제"),
        );
      },
      { class: "danger" },
    ),
  ], anchor);
}
function logExecution(id, level, message) {
  const entries = executionLogs.get(id) || [];
  entries.push({at:new Date().toLocaleTimeString(locale()), level, message});
  executionLogs.set(id, entries.slice(-100));
}
// Formatting and laying out a big body once per response, not once per click.
let bodyViews = new WeakMap();
function bodyView(res) {
  let view = bodyViews.get(res);
  if (view) return view;
  const binary = binaryType(res.headers, res.body);
  if (binary) {
    view = el("div", {
      class: "empty-response",
      text: tr`글자로 볼 수 없는 응답입니다. ${binary} · ${(res.bytes || 0).toLocaleString(locale())} B`,
    });
  } else {
    let text = res.body, json = true;
    try {
      text = formatJson(text);
    } catch {
      json = false;
    }
    view = numberedLines(String(text ?? ""), json);
  }
  bodyViews.set(res, view);
  return view;
}
function responseStatus(res, waiting) {
  if (waiting) return statusLine({ tone: "pending", result: tr("보내는 중…") });
  if (!res) return statusLine({});
  const elapsed = `${res.elapsed || 0} ms`;
  if (res.cancelled) return statusLine({ tone: "pending", result: tr("취소됨"), details: [elapsed] });
  if (!res.status) return statusLine({ tone: "error", result: tr("실패"), details: [elapsed] });
  return statusLine({
    tone: res.status >= 400 ? "error" : "ok",
    result: res.status,
    details: [elapsed, `${(res.bytes || 0).toLocaleString(locale())} B`],
  });
}
const copyable = (res) => !!res?.body && !binaryType(res.headers, res.body);
const copyResponse = (res) => action(async () => {
  await api.copy(res.body);
  status(tr("응답 본문을 복사했어요."));
});
// This session's responses, then the ones kept from before the app was opened.
function responsesOf(col, r) {
  const id = col.id + r.id;
  if (!earlier.has(id)) {
    earlier.set(id, []);
    api["response-history"]?.(col.id, r.id).then((entries) => {
      const past = entries.filter((entry) => entry.at < performance.timeOrigin);
      if (!past.length) return;
      earlier.set(id, past.map(({ at, ...entry }) => ({ ...entry, key: entry.id, time: at, past: true })));
      if (["history", "compare"].includes(subtabs.get(id + "response"))) renderResponse(col, r);
    }).catch((e) => status(e.message));
  }
  return [...history.filter((entry) => entry.id === id), ...earlier.get(id)];
}
// Track was cleared, so the responses kept there cannot be shown any more.
window.addEventListener("free-rider:track-cleared", () => {
  earlier.clear();
  const opened = openedRequest();
  if (opened && ["history", "compare"].includes(subtabs.get(opened.id + "response"))) renderResponse(opened.col, opened.r);
});
function compareResponses(col, r, choice = {}) {
  const id = col.id + r.id;
  compared.set(id, { left: null, right: null, ...choice });
  subtabs.set(id + "response", "compare");
  if (document.querySelector(".response-pane")) renderResponse(col, r);
}
// Both sides must be answers to the same request: the one on the screen now.
function sendToCompare(col, r, environmentId) {
  const target = structuredClone(col.environments.find((item) => item.id === environmentId)), here = structuredClone(env(col));
  if (!target || busy) return;
  // Editing goes on while the first answer is awaited; both get what was on the screen.
  const frozen = structuredClone(col), request = structuredClone(r);
  // The newest answer from the environment in use, if nothing was edited since.
  const newest = responsesOf(col, r).find((entry) => entry.response?.status && entry.environmentId === here.id);
  const current = newest?.sent.request === requestPrint(request, frozen) && newest.sent.environment === environmentPrint(here);
  const go = async () => {
    const ask = async (environment, more) => {
      const answer = await sendRequest(frozen, request, { environment, fixed: true, ...more });
      return !answer || answer.cancelled ? null : history.find((entry) => entry.response === answer);
    };
    const base = current ? newest : await ask(here);
    const entry = base && await ask(target, { apart: true });
    if (entry) compareResponses(col, r, { left: base.key, right: entry.key });
  };
  if (onlyReads(r.method)) return void go();
  modal(tr`${target.name} 환경으로 보낼까요?`, el("div", {},
    el("p", { text: tr`${r.method} 요청은 서버의 데이터를 바꿀 수 있어요.` }),
    current ? null : el("p", { text: newest
      ? tr`마지막 응답을 받은 뒤 요청이나 환경이 바뀌어서 ${here.name} 환경에도 다시 보내요.`
      : tr`아직 받은 응답이 없어서 ${here.name} 환경에도 함께 보내요.` }),
    el("p", { class: "hint", text: r.method + " " + r.url })), () => void go(), tr("보내기"));
}
function historyRows(col, r) {
  const entries = responsesOf(col, r), now = entries.find((entry) => !entry.apart);
  return el("div", { class: "response-history" }, entries.map((entry) => {
    const kept = entry.past || entry.response;
    return el("div", { class: "history-entry" },
      el("span", { text: entryLabel(entry) }),
      el("span", { class: "history-detail", text: `${entry.method} · ${entry.elapsed} ms` }),
      entry === now ? el("span", { class: "history-detail", text: tr("지금 응답") })
        : button(tr("지금 응답과 비교"), () => compareResponses(col, r, { left: entry.key }), {
          class: "text-button", disabled: !kept, title: kept ? "" : tr("오래된 큰 응답이라 본문을 지웠어요"),
        }));
  }));
}
function responseView(col, r) {
  const id = col.id + r.id,
    res = responses.get(id),
    tab = subtabs.get(id + "response") || "body",
    waiting = sending?.id === id,
    root = el("div", { class: "response-pane" + (waiting ? " waiting" : "") }),
    showTab = (name) => {
      subtabs.set(id + "response", name);
      renderResponse(col, r);
    };
  const tools = el(
    "div",
    { class: "response-tools" },
    responseStatus(res, waiting),
    button(
      "",
      () => {
        state.layout = state.layout === "vertical" ? "horizontal" : "vertical";
        render();
      },
      {
        class: "layout-toggle icon-button",
        "data-lucide": state.layout === "vertical" ? "panel-right" : "panel-bottom",
        title: state.layout === "vertical" ? tr("응답을 오른쪽에 보기") : tr("응답을 아래에 보기"),
        "aria-label": state.layout === "vertical" ? tr("응답을 오른쪽에 보기") : tr("응답을 아래에 보기"),
      },
    ),
    button("", () =>
      copyResponse(res), {
      class: "icon-button",
      title: withKeys(tr("응답 본문 복사"), "copy-response"),
      "aria-label": tr("응답 본문 복사"),
      "data-lucide": "copy",
      disabled: !copyable(res),
    }),
  );
  root.append(
    el(
      "div",
      { class: "response-toolbar" },
      tabs(
        [
          ["body", "Body"],
          ["headers", "Headers"],
          ["history", "History"],
          ["compare", "Compare"],
          ["console", "Console"],
          // Last, so the number keys of the others stay the same without it.
          ...(r.openapi || Object.keys(r.responses || {}).length
            ? [["schema", "Schema"]]
            : []),
        ],
        tab,
        showTab,
      ),
      tools,
    ),
  );
  const bar = findBar(root, () => {
    closeFind();
    renderResponse(col, r);
    document.querySelector('.response-pane .subtabs .active')?.focus();
  });
  if (bar) root.append(bar);
  if (tab === "compare") {
    root.append(compareView({
      id,
      entries: responsesOf(col, r),
      choice: compared.get(id) || {},
      environments: col.environments.filter((item) => item !== env(col)),
      busy,
      print: requestPrint(requestNow(col, r.id), col),
      read: async (entry) => {
        if (!entry.past) return entry.response;
        try {
          return await api["response-history-get"](entry.key);
        } catch (error) {
          // Track keeps a limited number: what it let go of is no longer offered.
          earlier.set(id, (earlier.get(id) || []).filter((item) => item !== entry));
          queueMicrotask(() => renderResponse(col, r));
          throw error;
        }
      },
      choose: (choice) => compareResponses(col, r, { ...compared.get(id), ...choice }),
      sendTo: (environment) => sendToCompare(col, requestNow(col, r.id), environment),
    }));
    return root;
  }
  if (tab === "console") {
    const entries = executionLogs.get(id) || [];
    root.append(button(tr("Console 지우기"), () => {executionLogs.delete(id); renderResponse(col, r);}, {class:"clear-console quiet", disabled: !entries.length}));
    if (!entries.length) root.append(el("p",{class:"hint",text:tr("요청을 보내면 로그가 쌓여요.")}));
    const log = el("div", { class: "execution-logs" }, entries.map(entry => el("div", {
      class:"execution-log " + entry.level,
      text:entry.at + "  " + entry.level.toUpperCase() + "  " + entry.message
    })));
    root.append(log);
    queueMicrotask(() => (log.scrollTop = log.scrollHeight)); // The latest run is last.
    return root;
  }
  if (tab === "history") {
    const list = historyRows(col, r);
    if (list.children.length) root.append(list);
    else
      root.append(
        el("div", {
          class: "empty-response",
          text: tr("요청을 보내면 기록이 쌓여요."),
        }),
      );
    return root;
  }
  if (tab === "schema") {
    root.append(responseSchemaView(r));
    return root;
  }
  if (!res) {
    root.append(
      el("div", {
        class: "empty-response",
        text: waiting ? tr("응답을 기다리고 있어요…") : tr`Send를 누르면 응답이 여기에 보여요. 단축키는 ${shortcutKeys("send-request")[0]}예요.`,
      }),
    );
    return root;
  }
  if (res.error) {
    root.append(
      el("div", { class: "response-failure" + (res.cancelled ? " cancelled" : ""), role: "alert" },
        el("strong", { text: res.cancelled ? tr("요청을 취소했어요") : tr("응답을 받지 못했어요") }),
        res.cancelled ? null : el("p", { text: res.error }),
        res.cancelled ? null : button(tr("Console 보기"), () => showTab("console"), { class: "text-button" }),
      ),
    );
    return root;
  }
  if (res.scriptError)
    root.append(
      el("div", { class: "response-notice", role: "alert" },
        el("span", { text: tr`응답은 받았지만 Interceptor에서 오류가 났습니다. ${res.scriptError}` }),
        button(tr("Console 보기"), () => showTab("console"), { class: "text-button" }),
      ),
    );
  root.append(
    tab === "headers"
      ? headerList(res.headers)
      : bodyView(res),
  );
  return root;
}
// `apart` keeps the answer out of the response area: it came from another environment, to compare.
async function sendRequest(col, r, {
  fromRunner = false,
  environment: fixedEnvironment = null,
  interceptors: fixedInterceptors = null,
  apart = false,
  // `r` is a copy to send as it is, not the request being edited.
  fixed = false,
} = {}) {
  if (!fromRunner && !fixed) r = drafts.get(col.id, r);
  if ((r.type || "http") !== "http") {
    if (fromRunner)
      throw Error(tr("실시간 요청은 Ride에서 실행할 수 없습니다."));
    return toggleRealtimeConnection(col, r);
  }
  if (busy && !fromRunner) return;
  const environment = structuredClone(fixedEnvironment || env(col));
  const startedAt = performance.now();
  // The open tab may be another request, whose Send button was waiting.
  const redraw = () => {
    const tab = active();
    const shown = tab?.kind === "request" ? openRequest(tab) : r;
    renderResponse(state.collections.find((x) => x.id === tab?.cid) || col, shown);
  };
  // Before it is sent: it may be edited while the answer is awaited.
  const sent = { request: requestPrint(r, col), environment: environmentPrint(environment), url: r.url };
  if (!fromRunner) {
    busy = true;
    sending = { id: col.id + r.id, cancelled: false };
    redraw();
  }
  logExecution(col.id + r.id, "info", tr`${r.method} 요청 시작 · 환경 ${environment.name}`);
  // A collection variable or a script may stand in for it, so say it even when nothing fails.
  const off = offVariablesUsed(environment, [r, col.headers, col.authConfig, col.folders], fixedInterceptors || col.interceptors);
  if (off.length) logExecution(col.id + r.id, "info", tr`꺼 둔 환경변수라 쓰지 않음: ${off.join(", ")}`);
  status(tr`${r.name} 보내는 중…`);
  let result, refused = false;
  try {
    result = await api.send(readyToSend(r), environment, col, structuredClone(fixedInterceptors || col.interceptors || {}));
    for(const line of result.logs || []) logExecution(col.id+r.id,"info",line);
    if(result.scriptError) logExecution(col.id+r.id,"error",result.scriptError);
    logExecution(col.id + r.id, "info", "HTTP " + result.status + " · " + result.elapsed + " ms");

    status(
      `${r.name}: ${result.status}${result.variables.length ? tr` · 변수 저장: ${result.variables.join(", ")}` : ""}`,
    );
  } catch (e) {
    // The person said no to the address: nothing was sent, and nothing went wrong.
    refused = !fromRunner && e.message.includes(tr("보내지 않았어요. 주소를 확인한 뒤 다시 보내요."));
    const cancelled = fromRunner ? rideManualStop : sending.cancelled || refused;
    const elapsed = Math.round(performance.now() - startedAt);
    result = { status: 0, body: "", error: e.message, headers: {}, elapsed, cancelled };
    logExecution(col.id + r.id, cancelled ? "info" : "error", e.message);
    if (refused) status(tr("보내지 않았어요. 주소를 확인한 뒤 다시 보내요."));
    else if (cancelled) status(tr`${r.name} 요청을 취소했습니다.`);
    else if (fromRunner) status(tr`${r.name} 요청 실패: ${e.message}`);
    else showError(tr`${r.name} 요청 실패: ${e.message}`);
  }
  if (!apart && !refused) {
    responses.set(col.id + r.id, result);
    // Compare goes back to the newest pair, unless only the older side was chosen.
    if (compared.get(col.id + r.id)?.right) compared.delete(col.id + r.id);
  }
  // What was not sent has no answer to show or to compare.
  if (!refused) history = addResponse(history, {
    id: col.id + r.id,
    time: Date.now(),
    environment: environment.name,
    environmentId: environment.id,
    apart,
    sent,
    method: r.method,
    status: result.status,
    elapsed: result.elapsed,
    cancelled: result.cancelled,
    response: result,
  });
  if (fromRunner) render();
  else {
    busy = false;
    sending = null;
    redraw();
  }
  return result;
}
function scriptsView(col) {
  const interceptors = col.interceptors ||= {enabled:false,before:"",after:""};
  const root=el("div",{class:"view-inner","data-view":"scripts"});
  root.append(el("h2",{text:"Collection Interceptors"}),
    el("p",{class:"muted",text:tr("이 컬렉션의 단일 요청과 컬렉션 실행에만 적용합니다. Before Request는 전송 직전, After Response는 응답 수신 뒤 실행합니다.")}),
    el("label",{},el("input",{type:"checkbox",checked:interceptors.enabled,onChange:e=>{interceptors.enabled=e.target.checked;mark(col);}})," " + tr("활성화")),
    field("Before Request · req, ctx",textarea(interceptors.before,v=>{interceptors.before=v;mark(col);},{"aria-label":"Before Request Interceptor",placeholder:'req.headers.set("Authorization", "Bearer " + ctx.vars.get("accessToken"));'})),
    field("After Response · req, res, ctx",textarea(interceptors.after,v=>{interceptors.after=v;mark(col);},{"aria-label":"After Response Interceptor",placeholder:'if (res.status === 200) ctx.vars.set("accessToken", res.json().accessToken);'})),
    el("pre",{class:"code-block",text:`req.method / req.url / req.body
req.headers.get / set / delete
res.status / res.headers.get / res.text() / res.json()
ctx.env.get("KEY")
ctx.vars.get / set / delete
ctx.log("${tr("실행 로그")}")`}),
    button(tr("저장"),()=>save(),{class:"primary"}),
    el("p",{class:"hint",text:tr("Interceptor 로그는 요청의 Console 탭에서 확인합니다. 파일·셸·직접 네트워크 API는 제공하지 않습니다.")}));
  return root;
}
// Keep an active Mock Proxy aligned with the selected collection environment.
async function syncRunningMockEnvironment(col){
  try{
    const runtime=await api["mock-state"]();
    if(runtime.enabled && runtime.collectionId===col.id)
      await api["mock-update"](mockServerConfig(state,col));
  }catch(error){status(tr`Mock Upstream 갱신 실패: ${error.message}`);}
}
async function importEnv(col, target) {
  const values = await api["import-env"]();
  if (!values) return;
  const names = Object.keys(values);
  if (!names.length) throw Error(tr("파일에서 가져올 값을 찾지 못했습니다."));
  const replaced = names.filter((name) => target.values[name] && target.values[name] !== values[name]);
  const apply = () => {
    Object.assign(target.values, values);
    mark(col);
    render();
    void syncRunningMockEnvironment(col);
    status(tr`${target.name} 환경에 값 ${names.length}개를 가져왔습니다.`);
  };
  if (!replaced.length) return apply();
  modal(
    tr(".env 값 가져오기"),
    el("div", {},
      el("p", { text: tr`${target.name} 환경에 이미 있는 값 ${replaced.length}개가 파일의 값으로 바뀝니다.` }),
      el("p", { class: "hint", text: replaced.join(", ") }),
    ),
    apply,
    tr("바꾸기"),
  );
}
function environments(col) {
  const root = el("div", { class: "view-inner", "data-view": "environments" }),
    current = env(col);
  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: tr("환경변수") }),
      el(
        "div",
        { class: "actions" },
        button(tr(".env 파일 연결"), () => action(async () => {
          const file=await api["env-connect"](); if(!file) return;
          let linked=col.environments.find(e=>e.file?.path===file.path);
          if(!linked) {
            linked={id:crypto.randomUUID(),name:file.name,values:file.values,file};
            col.environments.push(linked);
          }
          selectEnvironment(col, linked.id); mark(col); render(); void syncRunningMockEnvironment(col);
        }),{id:"connectEnvFile",title:tr("파일과 이어진 새 환경을 만듭니다. 파일을 고치고 저장할 수 있습니다.")}),
        button(tr(".env 값 가져오기"), () => action(() => importEnv(col, current)), {
          disabled: !!current.file,
          title: current.file
            ? tr("파일과 연결된 환경입니다. 아래에서 파일 내용을 고치세요.")
            : tr`파일의 값을 ${current.name} 환경에 한 번 복사합니다. 파일과 이어지지는 않습니다.`,
        }),
        button(tr("새 환경"), () =>
          askName(tr("새 환경"), "", (name) => {
            const e = { id: crypto.randomUUID(), name, values: {} };
            col.environments.push(e);
            selectEnvironment(col, e.id);
            mark(col);
            render();
            void syncRunningMockEnvironment(col);
          }),
        ),
      ),
    ),
  );
  const list = el(
      "div",
      { class: "env-list" },
      el("h3", { text: tr("환경 목록") }),
      col.environments.map((e) =>
        button(
          e.name,
          () => {
            selectEnvironment(col, e.id);
            render();
            void syncRunningMockEnvironment(col);
          },
          { class: e === current ? "active" : "", "aria-current": String(e === current) },
        ),
      ),
    ),
    details = el("div", { class: "env-details" });
  let revealed = false;
  details.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: current.name }),
      el(
        "div",
        { class: "actions" },
        button(tr("값 보기"), (event) => {
          revealed = !revealed;
          event.target.textContent = revealed ? tr("값 숨기기") : tr("값 보기");
          redraw();
        }),
        button(tr("이름 변경"), () =>
          askName(tr("환경 이름 변경"), current.name, (name) => {
            current.name = name;
            mark(col);
            render();
          }),
        ),
        button(tr("복제"), () => {
          const copy = structuredClone(current);
          copy.id = crypto.randomUUID();
          copy.name = copyName(copy.name, col.environments);
          delete copy.file;
          col.environments.push(copy);
          selectEnvironment(col, copy.id);
          mark(col);
          render();
          void syncRunningMockEnvironment(col);
        }),
        button(
          tr("삭제"),
          () => {
            modal(
              tr("환경 삭제"),
              el("p", { text: tr`${current.name} 환경과 그 안의 값을 삭제할까요?` }),
              () => {
                col.environments = col.environments.filter(
                  (e) => e !== current,
                );
                mark(col);
                render();
              },
              tr("삭제"),
            );
          },
          {
            class: "danger",
            disabled: col.environments.length === 1,
            title: col.environments.length === 1 ? tr("환경은 하나 이상 있어야 합니다.") : "",
          },
        ),
      ),
    ),
  );
  if(current.file) {
    details.append(el("p",{class:"muted",text:current.file.path}),
      textarea(current.file.text,text=>{current.file.text=text;mark(col);},{"aria-label":tr("환경 파일 내용")}),
      el("div",{class:"actions"},
        button(tr("편집 내용 적용"),()=>action(async()=>{
          current.values=await api["env-parse"](current.file.text); mark(col);render();
          status(tr("선택 환경에 적용했습니다. 파일 저장은 별도입니다."));
        })),
        button(tr("파일 저장"),()=>action(async()=>{
          const file=await api["env-write"](current.file.path,current.file.text,current.file.revision);
          current.file=file;current.values=file.values;mark(col);render();
        })),
        button(tr("다시 읽기"),()=>modal(tr("환경 파일 다시 읽기"),
          el("p",{text:tr("편집 중인 내용을 파일의 최신 내용으로 바꿉니다.")}),
          async()=>{const file=await api["env-read"](current.file.path);current.file=file;current.values=file.values;mark(col);render();},
          tr("다시 읽기")))
      ));
  }
  const rows = Object.entries(current.values).map(([key, value]) => ({
      key,
      value,
      enabled: !isOff(current, key),
    })),
    area = el("div"),
    repeated = el("p", { class: "hint", role: "status", hidden: true });
  function redraw() {
    area.replaceChildren(
      table(
        rows,
        columns,
        (rows) => {
          const named = new Map(rows.filter((r) => r.key).map((r) => [r.key, r]));
          if (!current.file)
            current.values = Object.fromEntries([...named].map(([key, r]) => [key, r.value]));
          setOff(current, [...named].filter(([, r]) => r.enabled === false).map(([key]) => key));
          const twice = [...named.keys()].filter((key) => rows.filter((r) => r.key === key).length > 1);
          repeated.textContent = twice.length
            ? tr`이름이 같으면 마지막 줄만 저장합니다: ${twice.join(", ")}` : "";
          repeated.hidden = !twice.length;
          mark(col);
        },
        { secrets: !revealed },
      ),
    );
    lockFileRows();
  }
  // The file holds the names and values. Only the switches belong to the app.
  function lockFileRows() {
    if (current.file) area.querySelectorAll("input:not([type=checkbox]),button,select").forEach((node) => node.disabled = true);
  }
  details.append(
    area,
    repeated,
    el("p", { class: "hint", text: tr("체크를 끄면 값은 남고 요청에만 쓰지 않아요.") }),
    el("p", {
      class: "hint",
      text: tr("값은 이 컴퓨터에 암호화해 저장해요. 내보낸 파일과 Git에는 변수 이름만 들어가요. 응답에서 꺼낸 토큰은 앱을 끄면 사라져요."),
    }),
    button(tr("꺼낸 토큰 지우기"), () =>
      action(async () => {
        await api["clear-tokens"]();
        status(tr("응답에서 꺼낸 토큰을 지웠습니다."));
      }),
    ),
  );
  redraw();
  root.append(el("div", { class: "env-layout" }, list, details));
  return root;
}
function specView(col) {
  const auth = specAuthEditor(specAuths.get(col.id, col.source), value => specAuths.set(col.id, col.source, value));
  const root = el("div", { class: "view-inner", "data-view": "spec" });
  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: tr("OpenAPI 명세") }),
      button(tr("OpenAPI 파일 가져오기"), () =>
        action(async () => {
          const imported = await api["import-spec"]();
          if (!imported) return;
          col.sourceFile=imported.sourceFile;mark(col);
          beginSyncReview(col, {...imported, generated:imported.requests});
        }),
      ),
    ),
  );
  root.append(
    el("p", {
      class: "muted",
      text: tr("OpenAPI 3.x 파일 또는 URL을 연결하고 변경을 검토합니다."),
    }),
    field(
      tr("명세 URL"),
      input(
        col.source,
        (v) => {
          const changed = String(col.source || "").trim() !== v.trim();
          col.source = v;
          if (changed) auth.reset();
          mark(col);
        },
        { placeholder: "https://api.example.com/openapi.json" },
      ),
    ),
    auth.element,
    button(
      tr("명세 동기화"),
      () =>
        action(async () => {
          if (!col.source) throw Error(tr("명세 URL을 입력하세요."));
          status(tr("명세를 불러오는 중…"));
          const result = await api["sync-spec"](col.source, col.requests, auth.value());
          beginSyncReview(col, result);
        }),
      { class: "primary" },
    ),
    el("h2", { text: tr("마지막 동기화") }),
    el("p", {
      class: "muted",
      text: showSyncSummary(col.lastSync) || tr("아직 동기화한 명세가 없습니다."),
    }),

  );
  if(col.syncUndo) root.append(button(tr("직전 명세 반영 복원"), () => modal(
    tr("직전 명세 반영 복원"), el("p",{text:tr("요청과 실행 목록을 직전 반영 전 상태로 되돌립니다. 반영 이후의 요청 수정도 되돌아갑니다.")}),
    async () => {
      if(col.requests.some(r=>drafts.changed(col.id,r))) throw Error(tr("요청 편집을 먼저 저장하거나 버려주세요."));
      const restored=structuredClone(col);Object.assign(restored,col.syncUndo);delete restored.syncUndo;
      await saveCollectionTransaction(col,restored);
      col.requests.forEach(r=>drafts.discard(col.id,r.id));syncReviews.delete(col.id);render();
      status(tr("직전 명세 반영을 복원했습니다."));
    }, tr("복원")), {id:"undoSync"}));
  if(col.sourceFile) root.append(el("div",{class:"actions"},
    el("span",{class:"muted",text:col.sourceFile}),
    button(tr("연결한 명세 파일 다시 읽기"),()=>action(async()=>{
      const result=await api["sync-spec-file"](col.sourceFile);
      beginSyncReview(col,{...result,generated:result.requests});
    }),{id:"reloadSpecFile"}),
    button(tr("파일 연결 해제"),()=>{delete col.sourceFile;mark(col);render();})));
  const pending = syncReviews.get(col.id);
  if (pending) root.append(reviewView(pending.review, (selected, choices) => action(async () => {
    if (col.requests.some(r => selected.includes(r.id) && drafts.changed(col.id,r)))
      throw Error(tr("선택한 요청에 저장하지 않은 편집이 있습니다. 먼저 저장하거나 버린 후 다시 검토하세요."));
    const requests = applyReview(col.requests, pending.review, selected, choices);
    await applySync(col, {...pending.result,requests,counts:{
      added:pending.review.changes.filter(c=>selected.includes(c.id)&&c.type==="added").length,
      updated:pending.review.changes.filter(c=>selected.includes(c.id)&&c.type==="updated").length,
      removed:pending.review.changes.filter(c=>selected.includes(c.id)&&c.type==="removed").length
    }}, selected);
  })));
  return root;
}
function beginSyncReview(col, result) {
  syncReviews.set(col.id,{result,review:preview(col.requests,result.generated)});
  render();
  status(tr("변경 검토 후 반영할 엔드포인트를 선택하세요."));
}
async function saveCollectionTransaction(col,next) {
  const before=structuredClone(col), kept=t=>t.cid!==col.id || t.kind!=="request" || next.requests.some(r=>r.id===t.id);
  await saveInTurn(async()=>{
    let written;
    const snapshot=await storeWorkspace(()=>{
      const value=structuredClone(state);
      // An AI tool may have changed this collection since `next` was made from it.
      if(JSON.stringify(col)!==JSON.stringify(before)) mergeObject(next,before,structuredClone(col));
      written=structuredClone(col);
      value.collections=value.collections.map(c=>c.id===col.id?structuredClone(next):c);
      value.tabs=value.tabs.filter(kept);
      return value;
    });
    mergeChanged(col,written,next);
    state.tabs=state.tabs.filter(kept);
    requestHistory.discardCollection(col.id);
    await markSaved(snapshot);
  });
}
async function applySync(col, result, selected) {
  const next=structuredClone(col);
  next.syncUndo={
    requests:structuredClone(col.requests),
    title:col.title,
    lastSync:col.lastSync || ""
  };
  if(Array.isArray(col.rides)) {
    next.syncUndo.rides=structuredClone(col.rides);
    next.syncUndo.activeRideId=col.activeRideId;
  }
  if(Array.isArray(col.runPlan)) {
    next.syncUndo.runPlan=structuredClone(col.runPlan);
    next.syncUndo.stopOnFailure=!!col.stopOnFailure;
  }
  next.requests=result.requests;
  if(!col.requests.length) next.title=result.title || col.title;
  for(const ride of next.rides || [])
    ride.steps=(ride.steps || []).filter(step=>next.requests.some(r=>r.id===step.requestId));
  if(next.runPlan)
    next.runPlan=next.runPlan.filter(item=>next.requests.some(r=>r.id===item.id));
  const n=result.counts;
  const changesApplied = hasSyncChanges(col, next);
  next.lastSync=syncSummary(new Date(),n);
  await saveCollectionTransaction(col,next);
  selected.forEach(id=>drafts.discard(col.id,id));
  syncReviews.delete(col.id);render();status(showSyncSummary(col.lastSync));
  const offerCommit = () => {
    const repository = gitInfo.get(col.id);
    if (!changesApplied || !repository?.root || !state.collections.includes(col)) return;
    offerSyncCommit({
      collection: col, repository, counts: n, api, modal, status,
      onCommitted(info) { gitInfo.set(col.id, info); render(); },
    });
  };
  const target = env(col);
  const currentBaseUrl = String(target.values.baseUrl || "").trim();
  // A new collection starts with a placeholder address nobody typed.
  if ((!currentBaseUrl || currentBaseUrl === DEFAULT_BASE_URL) && result.baseUrl && result.baseUrl !== currentBaseUrl) {
    let proposed = result.baseUrl;
    modal(tr("baseUrl 등록"), el("div", {},
      el("p", {text:currentBaseUrl
        ? tr`${target.name} 환경의 baseUrl이 기본값(${currentBaseUrl})입니다. 명세의 서버 주소로 바꿀까요?`
        : tr`${target.name} 환경에 baseUrl이 없습니다. 명세의 서버 주소를 등록할까요?`}),
      field("baseUrl", input(proposed, value => proposed = value, {id:"suggestedBaseUrl"})),
      el("p", {class:"hint",text:tr("취소하면 명세 변경만 유지하고 환경변수는 등록하지 않습니다.")})
    ), () => {
      let parsed;
      try { parsed = new URL(proposed); } catch { throw Error(tr("절대 URL을 입력하세요.")); }
      if (!["http:", "https:"].includes(parsed.protocol)) throw Error(tr("HTTP/HTTPS 주소를 입력하세요."));
      target.values.baseUrl = proposed;
      setOff(target, (target.disabled || []).filter((key) => key !== "baseUrl"));
      mark(col); render();
      status(tr`${target.name} 환경에 baseUrl을 등록했습니다. 저장 버튼으로 보관하세요.`);
    }, tr("등록"));
    // The baseUrl dialog must finish (confirm OR cancel) before offering Git.
    $("dialog").addEventListener("close", () => action(offerCommit), { once: true });
  } else {
    offerCommit();
  }
}
function endpointPicker(col, ride, insertAt = ride.steps.length) {
  let query = "", visible = [];
  const list = el("div", { class: "endpoint-picker" });
  const search = input("", (value) => {
    query = value;
    draw();
  }, {
    placeholder: tr("엔드포인트 이름·메서드·URL 검색"),
    "aria-label": tr("엔드포인트 검색"),
    onKeydown: (event) => {
      if (event.key !== "Enter" || !visible.length) return;
      event.preventDefault();
      insert(visible[0]);
    },
  });

  function insert(request) {
    insertRideStep(col, ride.id, request.id, insertAt++);
    mark(col);
    render();
    draw();
    search.focus();
    status(tr`${ride.name}: ${request.name} 삽입`);
  }

  function draw() {
    const needle = query.trim().toLowerCase();
    visible = col.requests.filter(
      (request) =>
        (!request.type || request.type === "http") &&
        (!needle ||
          (request.name + " " + request.method + " " + request.url + " " + request.group)
            .toLowerCase()
            .includes(needle)),
    );
    list.replaceChildren(
      ...visible.map((request) =>
        el(
          "button",
          {
            type: "button",
            class: "run-item endpoint-insert-item",
            onClick: () => insert(request),
          },
          requestBadge(request),
          el("span", {
            class: "endpoint-insert-name",
            text: (request.group ? request.group + " / " : "") + request.name,
          }),
          el("small", { text: request.url }),
          el("span", { class: "insert-hint", text: tr("삽입") }),
        ),
      ),
    );
    if (!visible.length)
      list.append(el("p", { class: "muted", text: tr("일치하는 HTTP 엔드포인트가 없습니다.") }));
  }

  draw();
  modal(
    tr("엔드포인트 삽입"),
    el(
      "div",
      { class: "ride-insert-palette" },
      search,
      el("p", {
        class: "hint",
        text: tr("클릭하거나 Enter로 현재 위치에 삽입합니다. 같은 엔드포인트도 여러 번 넣을 수 있습니다."),
      }),
      list,
    ),
    () => true,
    tr("닫기"),
  );
}

function rideStepKey(col, ride, stepId) {
  return col.id + ":" + ride.id + ":" + stepId;
}

function rideSummaryKey(col, ride) {
  return col.id + ":" + ride.id;
}

const stopRide = () => action(() => {
  rideManualStop = true;
  stopRun = true;
  return api.cancel();
});
function runnerView(col) {
  const root = el("div", { class: "view-inner", "data-view": "runner" });
  const list = rides(col);
  const ride = activeRide(col);
  const plan = ride.steps;
  const scenarioOptions=[["",tr("현재 Mock 서버 설정 유지")],...(col.mock?.scenarios||[]).map(x=>[x.id,x.name])];
  const summary = rideSummaries.get(rideSummaryKey(col, ride));

  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: "Ride" }),
      button(
        busy ? tr("중지") : tr("Ride 실행"),
        () =>
          busy
            ? stopRide()
            : runCollection(col, ride),
        { class: "primary", id: "runSelected" },
      ),
    ),
    el("p", {
      class: "muted",
      text: tr("코스는 저장된 HTTP 요청의 실행 순서입니다. Ride는 선택한 코스를 실제로 실행합니다."),
    }),
    el(
      "div",
      { class: "actions ride-toolbar" },
      select(
        ride.id,
        list.map((item) => [item.id, item.name]),
        (id) => {
          selectRide(col, id);
          mark(col);
          render();
        },
        { id: "rideSelect", disabled: busy, "aria-label": tr("코스 선택") },
      ),
      button(
        tr("새 코스"),
        () =>
          askName(tr("새 코스"), "", (name) => {
            createRide(col, name);
            mark(col);
            render();
          }),
        { disabled: busy, id: "newRide" },
      ),
      button(
        tr("이름 변경"),
        () =>
          askName(tr("코스 이름 변경"), ride.name, (name) => {
            renameRide(col, ride.id, name);
            mark(col);
            render();
          }),
        { disabled: busy },
      ),
      button(
        tr("삭제"),
        () =>
          modal(
            tr("코스 삭제"),
            el("p", { text: tr`${ride.name} 코스를 삭제할까요?` }),
            () => {
              removeRide(col, ride.id);
              mark(col);
              render();
            },
            tr("삭제"),
          ),
        { disabled: busy, class: "danger" },
      ),
    ),
  );

  root.append(
    el("label",{class:"mock-ride-toggle"},
      el("input",{type:"checkbox",checked:ride.useMockProxy===true,disabled:busy,
        onChange:event=>{ride.useMockProxy=event.target.checked;mark(col,{history:false});}}),
      " " + tr("Mock Proxy를 통해 Ride 실행")
    ),
    el("p",{class:"hint",text:tr("활성 Mock Proxy로 요청을 전달합니다. 저장된 요청 URL은 변경하지 않습니다. 절대 URL은 Upstream과 일치해야 합니다.")}),
    field(tr("이 코스의 Mock 시나리오"), select(ride.mockScenarioId||"",scenarioOptions,value=>{
      ride.mockScenarioId=value;
      mark(col,{history:false});
    },{disabled:busy,"aria-label":tr("코스 Mock 시나리오")})),
    el("p",{class:"hint",text:tr("시나리오를 선택한 코스는 자동으로 Mock Proxy를 경유합니다. 서버 실행이 필요하며 Ride 종료 후 이전 시나리오로 복원합니다.")})
  );

  if (summary) {
    const label =
      summary.state === "passed"
        ? "PASS"
        : summary.state === "failed"
          ? "FAIL"
          : summary.state === "running"
            ? "RUNNING"
            : "STOPPED";
    root.append(
      el(
        "div",
        { class: "ride-summary " + summary.state },
        el("strong", { text: label }),
        el("span", {
          text:
            summary.completed +
            "/" +
            summary.total +
            " steps" +
            (summary.failed ? " · " + summary.failed + " failed" : ""),
        }),
      ),
    );
  }

  root.append(
    el(
      "div",
      { class: "actions" },
      button(
        tr("요청 넣기"),
        () => endpointPicker(col, ride, plan.length),
        { id: "addEndpoints", disabled: busy },
      ),
      el(
        "label",
        {},
        el("input", {
          type: "checkbox",
          checked: ride.stopOnFailure !== false,
          disabled: busy,
          onChange: (event) => {
            ride.stopOnFailure = event.target.checked;
            mark(col);
          },
        }),
        " " + tr("실패 시 중단"),
      ),
    ),
  );

  if (!plan.length)
    root.append(
      el("p", {
        class: "hint",
        text: tr("엔드포인트를 검색해 삽입하면 이 Ride의 테스트 시퀀스가 됩니다."),
      }),
    );

  plan.forEach((step, index) => {
    const request = col.requests.find((item) => item.id === step.requestId);
    if (!request) return;
    const result = rideStepResults.get(rideStepKey(col, ride, step.id));

    root.append(
      el(
        "div",
        { class: "run-item ride-step", "data-step": step.id },
        button("", () => endpointPicker(col, ride, index), {
          "data-lucide": "plus",
          disabled: busy,
          title: tr("이 앞에 엔드포인트 삽입"),
          "aria-label": tr`${index + 1}번 앞에 엔드포인트 삽입`,
        }),
        el("span", { class: "ride-step-index", text: String(index + 1) }),
        requestBadge(request),
        button(request.name, () => open("request", request.id, col), {
          class: "text-button",
        }),
        button("", () => {
          moveRideStep(col, ride.id, step.id, -1);
          mark(col);
          render();
        }, { disabled: busy || index === 0, title: tr("위로"), "aria-label": tr("위로"), "data-lucide": "arrow-up" }),
        button("", () => {
          moveRideStep(col, ride.id, step.id, 1);
          mark(col);
          render();
        }, { disabled: busy || index === plan.length - 1, title: tr("아래로"), "aria-label": tr("아래로"), "data-lucide": "arrow-down" }),
        button(tr("삭제"), () => {
          removeRideStep(col, ride.id, step.id);
          mark(col);
          render();
        }, { disabled: busy, "data-remove-step": step.id }),
        el("span", {
          class: "result " + (!result || result.cancelled ? "pending" : runFailed(result) ? "error" : "ok"),
          text: result?.cancelled
            ? tr("취소됨")
            : result
            ? (runFailed(result) ? "FAIL" : "PASS") +
              " · " +
              (result.status || tr("오류")) +
              " · " +
              (result.elapsed || 0) +
              " ms"
            : tr("대기"),
        }),
        result
          ? button(
              tr("결과"),
              () =>
                modal(
                  tr`${request.name} 실행 결과`,
                  el(
                    "div",
                    {},
                    el("p", { text: result.error || ("HTTP " + result.status) }),
                    el("pre", { class: "response-body", text: result.body || "" }),
                  ),
                  () => true,
                  tr("닫기"),
                ),
            )
          : null,
      ),
    );
  });

  return root;
}

function runFailed(result) {
  return (
    !result ||
    result.scriptError ||
    !result.status ||
    result.status >= 400
  );
}

async function runCollection(col, ride = activeRide(col)) {
  if (busy) return;
  let selected = structuredClone(executionSteps(col, ride.id));
  const runEnvironment = structuredClone(env(col));
  const runContext = structuredClone(col);
  const stopOnFailure = ride.stopOnFailure !== false;
  const runInterceptors = structuredClone(col.interceptors || {});
  let scenarioLease=null;
  if(ride.useMockProxy || ride.mockScenarioId){
    try{
      const server=await api["mock-state"]();
      if(!server.enabled||server.collectionId!==col.id)
        throw Error(tr("Ride를 실행하려면 같은 컬렉션의 Mock Proxy를 먼저 연결하세요."));
      const upstream=resolveRideUpstream(mockUpstreamSetting(state,col),runEnvironment);
      selected=selected.map(step=>({
        ...step,request:routeRideThroughMockProxy(step.request,{url:server.url,upstream})
      }));
      if(ride.mockScenarioId){
        if(!(col.mock?.scenarios||[]).some(s=>s.id===ride.mockScenarioId))
          throw Error(tr("코스에 연결된 Mock 시나리오가 삭제되었습니다."));
        scenarioLease=await api["mock-scenario-acquire"](ride.mockScenarioId);
      }
    }catch(e){showError(e.message);return;}
  }

  if (!selected.length) {
    if(scenarioLease)await api["mock-scenario-release"](scenarioLease.token).catch(()=>{});
    status(tr("코스에 실행할 엔드포인트를 삽입하세요."));
    return;
  }

  busy = true;
  stopRun = false;
  rideManualStop = false;
  const summaryKey = rideSummaryKey(col, ride);
  selected.forEach(({ stepId }) =>
    rideStepResults.delete(rideStepKey(col, ride, stepId)),
  );
  rideSummaries.set(summaryKey, {
    state: "running",
    total: selected.length,
    completed: 0,
    failed: 0,
  });
  render();

  let completed = 0;
  let failed = 0;
  try {
    for (const { stepId, request } of selected) {
      if (stopRun) break;
      const result = await sendRequest(
        runContext,
        request,
        { fromRunner: true, environment: runEnvironment, interceptors: runInterceptors },
      );
      rideStepResults.set(rideStepKey(col, ride, stepId), result);
      completed++;
      const failedStep = runFailed(result);
      if (failedStep && !result.cancelled) failed++;
      rideSummaries.set(summaryKey, {
        state: "running",
        total: selected.length,
        completed,
        failed,
      });
      render();
      if (stopOnFailure && failedStep) {
        stopRun = true;
        break;
      }
    }
  } finally {
    if(scenarioLease){
      try{await api["mock-scenario-release"](scenarioLease.token);}
      catch(error){status(tr`Mock 시나리오 복원 실패: ${error.message}`);}
    }
    busy = false;
    const state =
      rideManualStop
        ? "stopped"
        : failed
          ? "failed"
          : completed === selected.length
            ? "passed"
            : "stopped";
    rideSummaries.set(summaryKey, {
      state,
      total: selected.length,
      completed,
      failed,
    });
    render();
    status(
      "Ride " +
        ride.name +
        ": " +
        state.toUpperCase() +
        " · " +
        completed +
        "/" +
        selected.length +
        " steps",
    );
  }
}
function gitView(col) {
  const root = el("div", { class: "view-inner", "data-view": "git" }),
    info = gitInfo.get(col.id);
  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: "Git" }),
      el("div", { class: "actions" },
        button(tr("새 저장소 만들기"), () => createGitRepositoryDialog({
          collectionId: col.id, api, modal, status,
          onCreated(info) { gitInfo.set(col.id, info); render(); },
        }), { id: "gitCreateRepository", class: info ? "" : "primary" }),
        button(tr("저장소 폴더 열기"), () =>
          action(async () => {
            const r = await api["git-open"](col.id);
            if (r) {
              gitErrors.delete(col.id);
              gitInfo.set(col.id, r);
              render();
            }
          }),
        ),
      ),
    ),
  );
  root.append(
    el("p", {
      class: "muted",
      text:
        info?.root ||
        tr("이미 있는 로컬 Git 저장소를 열거나 새로 만들어 이 컬렉션을 팀과 공유합니다."),
    }),
  );
  if (!info) {
    if (gitErrors.has(col.id))
      root.append(el("p", { class: "error", role: "alert",
        text: tr`지난번에 연결한 저장소를 열지 못했습니다. ${gitErrors.get(col.id)}` }));
    return root;
  }
  root.append(
    el("p", { text: tr`브랜치: ${info.branch}` }),
    el("pre", {
      class: "code-block",
      text: info.status || tr("커밋하지 않은 파일 변경이 없습니다."),
    }),
    el(
      "div",
      { class: "actions" },
      button(tr("컬렉션을 저장소에 저장"), () => {
        shareDialog(col, tr("컬렉션을 저장소에 저장"), async (options) => {
          gitInfo.set(col.id, await api["git-save"](col, options));
          render();
          status(tr("컬렉션을 저장소에 저장했습니다. 변경 내용을 확인하고 커밋하세요."));
        });
      }, { title: tr("지금 컬렉션을 저장소의 파일에 씁니다. 커밋은 하지 않습니다.") }),
      button(tr("변경 내용 확인 후 커밋"), () => action(() => commitDialog(col)), {
        id: "gitCommit",
        class: "primary",
      }),
      button(tr("새로고침"), () =>
        action(async () => {
          gitInfo.set(col.id, await api["git-status"](col.id));
          render();
        }),
      ),
    ),
    el("p", {
      class: "hint",
      text: tr("open-api.collection.json만 커밋합니다. 스테이징한 다른 파일은 그대로 둡니다. Push와 Pull은 쓰던 Git 도구로 하세요."),
    }),
  );
  root.append(el("h3",{text:tr("최근 컬렉션 커밋")}),
    info.commits?.length
      ? el("ul", { class: "commit-list" }, info.commits.map((commit) =>
          el("li", {}, el("code", { text: commit.hash }), el("span", { text: commit.message }))))
      : el("p", { class: "muted", text: tr("아직 커밋이 없습니다.") }));
  return root;
}
async function commitDialog(col) {
  const diff = await api["git-diff"](col.id);
  if (!diff.trim())
    throw Error(tr("커밋할 변경이 없습니다. 앱에서 고친 내용은 먼저 '컬렉션을 저장소에 저장'을 누르세요."));
  let message = "Update API collection";
  modal(
    tr("변경 내용 확인 후 커밋"),
    el("div", {},
      el("pre", { class: "code-block", tabIndex: 0, "aria-label": tr("변경 내용"), text: diff }),
      field(tr("커밋 메시지"), input(message, (v) => (message = v), { id: "gitCommitMessage" })),
    ),
    async () => {
      gitInfo.set(col.id, await api["git-commit"](col.id, message));
      render();
      status(tr("컬렉션을 커밋했습니다."));
    },
    tr("커밋"),
  );
}
// Linked before the app was closed. Never opens a folder nobody chose.
async function reconnectRepositories() {
  let changed = false;
  for (const { id } of [...state.collections]) {
    try {
      const info = await api["git-reconnect"]?.(id);
      if (!info || gitInfo.has(id)) continue;
      gitInfo.set(id, info);
    } catch (error) {
      gitErrors.set(id, error.message);
    }
    changed = true;
  }
  if (changed && ["git", "overview"].includes(active()?.kind)) render();
  else $("branchStatus").textContent = gitInfo.get(c()?.id)?.branch || "";
}
function applyRequestHistory(direction) {
  const tab = active();
  if (!tab || tab.kind !== "request") return false;
  const col = state.collections.find((item) => item.id === tab.cid);
  const saved = col?.requests.find((item) => item.id === tab.id);
  if (!col || !saved) return false;
  const draft = drafts.get(col.id, saved);
  const next =
    direction === "redo"
      ? requestHistory.redo(col.id, saved.id, draft)
      : requestHistory.undo(col.id, saved.id, draft);
  if (!next) {
    status(direction === "redo" ? tr("다시 적용할 변경이 없습니다.") : tr("되돌릴 변경이 없습니다."));
    return true;
  }
  for (const name of Object.keys(draft)) delete draft[name];
  Object.assign(draft, next);
  mark(col, { history: false });
  refreshDirty(col);
  render();
  status(direction === "redo" ? tr("변경을 다시 적용했습니다.") : tr("변경을 되돌렸습니다."));
  return true;
}
// How many writes of AI tools the page has taken over; main.cjs counts them. It
// refuses a save that has not seen the last one, because that save would put an
// older copy over it. `build` makes the workspace again after taking it over.
let seenRevision;
async function storeWorkspace(build) {
  if (!ready) throw Error(tr("저장된 작업을 아직 불러오지 않아서 저장하지 않았어요. 잠시 뒤 다시 저장해 주세요."));
  for (;;) {
    const snapshot = build();
    snapshot.collapsed = [...collapsed];
    const result = await api["workspace-save"](snapshot, { seen: seenRevision });
    if (!result?.stale) return snapshot;
    await mergeFromFile();
  }
}
function persist(only = null) {
  return saveInTurn(async () => {
    const snapshot = await storeWorkspace(() => drafts.snapshot(state, only));
    // Commit only after durable storage succeeds; preserve object references used by views.
    commitSaved(state, snapshot, only);
    await markSaved(snapshot);
    renderTabs();
  });
}
// `snapshot` has just reached the disk: everything except open request drafts, and
// except what changed while it was written.
async function markSaved(snapshot) {
  rememberSaved(snapshot);
  await countUnsaved();
}
async function countUnsaved() {
  dirty = unsavedCollections(state.collections, savedCollections, savedForm,
    (col) => col.requests.some((r) => drafts.changed(col.id, r)));
  await api["set-dirty"](dirty.size > 0);
}
async function saveRequest(tab = active()) {
  if (!tab || tab.kind !== "request") {
    status(tr("저장할 요청 탭을 선택하세요."));
    return;
  }
  const col = state.collections.find((item) => item.id === tab.cid);
  const target = col?.requests.find((item) => item.id === tab.id);
  if (!col || !target) {
    status(tr("저장할 요청을 찾을 수 없습니다."));
    return;
  }
  await action(async () => {
    await persist(tab);
    if (!drafts.changed(col.id, target)) drafts.discard(col.id, target.id);
    render();
    status(tr`${target.name} 요청을 저장했습니다.`);
  });
}
async function saveEverything() {
  await persist();
  render();
  status(tr("워크스페이스를 저장했습니다."));
}
setSaver(saveEverything);
const save = () => action(saveEverything);
// Shared files are written from saved requests, so open edits are saved first
// instead of being left out without a word.
function shareDialog(col, title, share, label = tr("저장")) {
  const unsaved = col.requests.filter((r) => drafts.changed(col.id, r)).length;
  const current = drafts.snapshot(state, { cid: col.id }).collections.find((x) => x.id === col.id);
  const notice = shareNotice(current);
  modal(
    title,
    el("div", {},
      unsaved
        ? el("p", { text: tr`저장하지 않은 요청 변경 ${unsaved}개를 먼저 저장한 뒤 공유합니다.` })
        : null,
      notice.element,
    ),
    async () => {
      if (unsaved) await persist({ cid: col.id });
      await share(notice.options());
    },
    label,
  );
}
function exportCollection(col) {
  shareDialog(
    col,
    tr("컬렉션 내보내기"),
    async (options) => {
      if (await api["save-collection"](col, options)) status(tr("컬렉션을 내보냈습니다."));
    },
    tr("내보내기"),
  );
}
function addCollection(col, kind = "overview") {
  state.collections.push(col);
  mark(col);
  open(kind, null, col);
}
function startBlankCollection() {
  askName(tr("새 컬렉션"), "", (name) => addCollection(collection(name)));
}
function startOpenApiCollection() {
  let source = "";
  const auth = specAuthEditor();
  modal(
    tr("OpenAPI로 시작하기"),
    el(
      "div",
      {},
      el("p", { class: "muted", text: tr("OpenAPI 3.x 파일 또는 URL에서 새 컬렉션을 시작합니다.") }),
      field(
        tr("명세 URL"),
        input(source, (value) => {
          if (source.trim() !== value.trim()) auth.reset();
          source = value;
        }, {
          placeholder: "https://api.example.com/openapi.json",
        }),
      ),
      auth.element,
      el(
        "div",
        { class: "actions" },
        button(tr("OpenAPI 파일 선택"), () =>
          action(async () => {
            const imported = await api["import-spec"]();
            if (!imported) return;
            const col = collection(imported.title || "OpenAPI Collection");
            col.sourceFile = imported.sourceFile;
            $("dialog").close();
            addCollection(col, "spec");
            beginSyncReview(col, {...imported, generated: imported.requests});
          }),
        ),
      ),
    ),
    async () => {
      source = source.trim();
      if (!source) throw Error(tr("OpenAPI URL을 입력하거나 파일을 선택하세요."));
      status(tr("OpenAPI 명세를 불러오는 중…"));
      const result = await api["sync-spec"](source, [], auth.value());
      const col = collection(result.title || "OpenAPI Collection");
      col.source = source;
      specAuths.set(col.id, source, auth.value());
      addCollection(col, "spec");
      beginSyncReview(col, result);
    },
    tr("URL로 시작"),
  );
}
function newCollectionFlow() {
  modal(
    tr("새 컬렉션"),
    el(
      "div",
      { class: "actions" },
      button(tr("빈 컬렉션으로 시작"), startBlankCollection, { "data-first": "" }),
      button(tr("OpenAPI로 시작하기"), startOpenApiCollection, { class: "primary" }),
    ),
    () => true,
    tr("닫기"),
  );
}
$("newCollection").onclick = newCollectionFlow;
const importCollection = () =>
  action(async () => {
    const value = await api["open-collection"]();
    if (value) {
      const col = normalize(value);
      if (state.collections.some((c) => c.id === col.id))
        col.id = crypto.randomUUID();
      addCollection(col);
      status(tr`${col.title} 컬렉션을 가져왔습니다. 요청 ${col.requests.length}개.`);
    }
  });
$("importCollectionFile").onclick = importCollection;
$("exportActiveCollection").onclick = () => exportCollection(c());
$("collectionActions").addEventListener("click", () => $("collectionActions").hidePopover(), true);
placeUnder($("collectionActions"), $("openCollection"));
$("navRequests").onclick = showRequests;
$("scriptsButton").onclick = () => open("scripts");
$("newRequest").onclick = () => newRequest();
$("collectionHome").onclick = () => open("overview");
$("collectionSwitch").addEventListener("click", () => {
  const picker = $("collectionPicker");
  picker.replaceChildren(...state.collections.map(col =>
    button(col.title, () => {
      picker.hidePopover();
      open("overview", null, col);
    }, {"aria-current": col.id === c().id ? "true" : "false"})
  ));
});
placeUnder($("collectionPicker"), $("collectionSwitch"));

$("envButton").onclick = () => open("environments");
$("specButton").onclick = () => open("spec");
$("gitButton").onclick = () => open("git");
$("runnerButton").onclick = () => open("runner");
$("mockButton").onclick = () => open("mock");
$("saveWorkspace").onclick = save;
$("toggleTreeCollapse").onclick = () => {
  if (isTreeFullyCollapsed(state.collections, collapsed)) {
    expandEntireTree(collapsed);
  } else {
    collapseEntireTree(state.collections, collapsed);
  }
  renderTree();
};
$("search").oninput = renderTree;
$("environmentSelect").onchange = (e) => {
  const collection=c();
  selectEnvironment(collection, e.target.value);
  render();
  void syncRunningMockEnvironment(collection);
};
function showShortcuts() {
  modal(
    tr("키보드 단축키"),
    el("div", { class: "shortcut-groups" }, shortcutGroups({ settings: !!api.language }).map(({ title, items }) =>
      el("section", {}, el("h3", { text: title }), el("dl", {}, items.flatMap(({ label, keys }) => [
        el("dt", { text: label }), el("dd", {}, keys.map((text) => el("kbd", { text }))),
      ]))))),
    () => true,
    tr("닫기"),
  );
}
$("shortcuts").onclick = showShortcuts;
$("quickFindButton").onclick = () => openQuickFind(quickFindItems());
// Hints of the buttons written in index.html.
function showKeysInHints() {
  for (const [id, label, shortcut] of [
    ["saveWorkspace", tr("모두 저장"), "save-workspace"],
    ["quickFindButton", tr("빠른 찾기"), "quick-find"],
    ["search", tr("목록에서 요청 찾기"), "filter-requests"],
    ["newRequest", tr("새 요청"), "new-request"],
    ["environmentSelect", tr("요청에 사용할 환경"), "switch-environment"],
    ["envButton", tr("환경변수 설정"), "environments"],
    ["importCollectionFile", tr("컬렉션 파일 가져오기"), "import-collection"],
    ["settingsButton", tr("설정"), "settings"],
    ["shortcuts", tr("키보드 단축키"), "shortcuts"],
    ["sidebarResizer", tr("두 번 누르면 접거나 펼쳐요"), "toggle-sidebar"],
  ]) $(id).title = withKeys(label, shortcut);
}
showKeysInHints();
function showSettings() {
  const picker = select(languageChoice(), [
    ["system", tr("시스템 언어 따르기")],
    // Each language keeps its own name, so people find theirs from any screen.
    ["ko", "한국어"],
    ["en", "English"],
  ], (value) => action(async () => {
    try {
      await changeLanguage(value);
    } finally {
      picker.value = languageChoice();
    }
  }), { id: "languageSelect" });
  modal(
    tr("설정"),
    el("div", {},
      field(tr("화면 언어"), picker),
      el("p", { class: "hint", text: tr("바꾸면 바로 적용해요. 컬렉션과 직접 지은 이름은 그대로 둬요.") }),
      api.onMcpChanged ? mcpSetting() : null,
    ),
    () => true,
    tr("닫기"),
  );
}
$("settingsButton").onclick = showSettings;
$("settingsButton").hidden = !api.language; // The browser demo has its own language switch.
window.addEventListener("free-rider:language", () => {
  bodyViews = new WeakMap();
  showKeysInHints();
  // Review notes are sentences, so write them again in the new language.
  for (const [id, pending] of syncReviews) {
    if (!state.collections.some((item) => item.id === id)) continue;
    const { selected, choices, revision } = pending.review;
    // Compare with the reviewed requests, so edits made since then are still caught.
    pending.review = { ...preview(revision, pending.result.generated), choices };
    pending.review.selected = selected && new Set(
      pending.review.changes.map((change) => change.id).filter((id) => selected.has(id)));
  }
  render();
  status(tr("화면 언어를 바꿨습니다."));
  showSettings();
});
// The open request with its unsaved edits, or null on every other screen.
function openedRequest() {
  const tab = active(), col = c();
  const saved = tab?.kind === "request" && col.requests.find((item) => item.id === tab.id);
  return saved ? { col, r: drafts.get(col.id, saved), id: col.id + saved.id } : null;
}
// The Nth choice of the tab row in one half of the request screen.
const pressSubtab = (half, number) =>
  document.querySelectorAll(`#view ${half} > .subtabs button, #view ${half} > .response-toolbar .subtabs button`)[number - 1]?.click();
const focusField = (id) => { $(id)?.focus(); $(id)?.select?.(); };
const REQUEST_COMMANDS = {
  "send-request": ({ col, r }) => {
    // In the message box the same keys send the message, not the connection button.
    if (document.activeElement?.dataset.role === "realtime-message") void action(() => sendRealtimeMessage(col, r));
    else if (isConcurrentOpen(col.id + r.id)) $("sendConcurrent")?.click(); // Asks first, or stops.
    else void sendRequest(col, r);
  },
  "save-request": () => void saveRequest(),
  "duplicate-request": ({ col, r }) => duplicateRequest(col, r.id),
  "rename-request": ({ col, r }) => renameRequest(col, r.id),
  "focus-url": () => focusField("requestUrl"),
  "copy-response": ({ id }) => {
    if (copyable(responses.get(id))) void copyResponse(responses.get(id));
    else status(tr("복사할 응답 본문이 없어요."));
  },
  "compare-response": ({ col, r, id }) => {
    if (document.querySelector(".response-pane")) compareResponses(col, r, compared.get(id));
  },
};
const COMMANDS = {
  "cancel-request": () => {
    if (sending) void cancelSending();
    else if (busy) void stopRide();
    else if (!stopConcurrent()) status(tr("보내는 중인 요청이 없어요."));
  },
  "save-workspace": () => void save(),
  "new-request": () => newRequest(),
  "new-folder": () => c() ? newFolder(c()) : newCollectionFlow(),
  "import-collection": () => void importCollection(),
  "quick-find": () => openQuickFind(quickFindItems()),
  "switch-environment": () => c() && openQuickFind(environmentItems(c()), { placeholder: tr("바꿀 환경 찾기"), recents: false }),
  environments: () => c() && open("environments"),
  "filter-requests": () => {
    window.dispatchEvent(new Event("free-rider:show-sidebar"));
    focusField("search");
  },
  "toggle-sidebar": () => window.dispatchEvent(new Event("free-rider:toggle-sidebar")),
  settings: () => api.language && showSettings(),
  shortcuts: showShortcuts,
  "close-tab": () => active() && closeTab(active()),
  "restore-tab": reopenClosedTab,
  "tab-next": () => cycleTab(1),
  "tab-previous": () => cycleTab(-1),
  "move-tab-left": () => moveTabByOffset(state.activeTab, -1),
  "move-tab-right": () => moveTabByOffset(state.activeTab, 1),
  "find-response": () => {
    const opened = openedRequest();
    // From the request list, or without a response area, the same keys look in the list.
    if (!opened || !document.querySelector(".response-pane") || document.activeElement?.closest("#tree")) return COMMANDS["filter-requests"]();
    openFind();
    renderResponse(opened.col, opened.r);
    focusField("responseFind");
  },
  "find-next": () => isFinding() ? findStep(1) : COMMANDS["find-response"](),
  "find-previous": () => isFinding() ? findStep(-1) : COMMANDS["find-response"](),
};
// Behind an open dialog, a question of an AI tool included, nothing may change.
// Quick find is one too, but takes some of the keys itself.
const behindDialog = () => !!document.querySelector("dialog[open]:not(#quickFind)");
// The keys, the macOS menu and quick find all come through here.
function handleAppShortcut(shortcut) {
  if (!ready) return;
  // Cancelling changes nothing that is being saved.
  if (isHeld() && shortcut !== "cancel-request") return whenFree(() => handleAppShortcut(shortcut));
  if (behindDialog()) return;
  if (quickFindOpen()) {
    // The same keys close it again, and ⌘Enter sends or runs what is chosen.
    if (shortcut === "quick-find") closeQuickFind();
    if (shortcut === "send-request") runQuickFind();
    return;
  }
  closeMenus(); // What a menu was opened for may be gone after the shortcut.
  const [, name, number] = /^(.+?)-?(\d)?$/.exec(shortcut);
  if (name === "select-tab") selectTab(numberedTabIndex(state.tabs.length, Number(number)));
  else if (name === "request-tab") pressSubtab(":is(.request-pane, .realtime-config-pane)", number);
  else if (name === "response-tab") pressSubtab(".response-pane", number);
  else if (REQUEST_COMMANDS[name]) {
    const opened = openedRequest();
    if (opened) REQUEST_COMMANDS[name](opened);
    else status(tr("요청 탭을 열면 쓸 수 있어요."));
  } else COMMANDS[name]?.();
}

/* ---- Everything quick find can open or run ---- */
function environmentItems(col) {
  return col.environments.map((item) => ({
    key: `${col.id}|env|${item.id}`, name: item.name, place: tr("이 환경으로 바꾸기"), kind: col.title, icon: "sliders-horizontal",
    words: "environment", current: item.id === env(col).id,
    run: () => {
      state.activeCollection = col.id;
      rememberRecent(`${col.id}|env|${item.id}`);
      selectEnvironment(col, item.id);
      render();
      void syncRunningMockEnvironment(col);
      status(tr`${item.name} 환경을 사용해요.`);
    },
  }));
}
function quickFindItems() {
  const here = c(), items = [];
  const opens = (kind, id, col, rest) => ({
    key: key({ cid: col.id, kind, id }), current: state.activeTab === key({ cid: col.id, kind, id }), run: () => open(kind, id, col), ...rest,
  });
  for (const col of here ? [here, ...state.collections.filter((item) => item !== here)] : []) {
    for (const saved of col.requests) {
      const r = drafts.peek(col.id, saved.id) || saved, type = requestTypeLabel(r);
      items.push(opens("request", r.id, col, {
        name: r.name, place: r.url, words: `${type} ${r.type || "http"}`, method: type, kind: [col.title, r.group].filter(Boolean).join(" / "),
        runNow: (r.type || "http") === "http" && !busy
          ? { label: tr`${env(col).name} 환경으로 ${r.method} 보내기`, run: () => { open("request", r.id, col); void sendRequest(col, saved); } } : null,
      }));
    }
    items.push(opens("overview", null, col, { name: col.title, kind: tr("컬렉션"), words: "collection", icon: "hexagon" }));
    for (const { path } of col.folders)
      items.push(opens("folder", path, col, { name: path.split("/").at(-1), place: path.includes("/") ? path : "", kind: `${col.title} · ${tr("폴더")}`, words: "folder", icon: "folder" }));
    items.push(...environmentItems(col));
    // Read as stored: asking run-plan.mjs would add a first course to a collection without one.
    for (const ride of col.rides || []) {
      const show = () => {
        if (!busy && ride.id !== col.activeRideId) { selectRide(col, ride.id); mark(col); }
        open("runner", null, col);
      };
      items.push({
        key: `${col.id}|ride|${ride.id}`, name: ride.name, kind: `${col.title} · Ride`, words: "ride course", icon: "play",
        current: active()?.kind === "runner" && col === here && ride.id === col.activeRideId, run: show,
        runNow: busy ? null : { label: tr("Ride 실행"), run: () => { show(); void runCollection(col, activeRide(col)); } },
      });
    }
  }
  const command = (id) => ({ key: "command|" + id, name: shortcutLabel(id), action: true, command: id, words: id.replaceAll("-", " "), kind: tr("동작"), run: () => handleAppShortcut(id) });
  const onRequest = openedRequest() ? Object.keys(REQUEST_COMMANDS) : [];
  items.push(...[
    "new-request", ...onRequest, ...(openedRequest() ? ["find-response"] : []), ...(busy ? ["cancel-request"] : []),
    ...(here ? ["new-folder"] : []), "save-workspace", "switch-environment", "filter-requests",
    "toggle-sidebar", "restore-tab", ...(active() ? ["close-tab"] : []), "import-collection",
    ...(api.language ? ["settings"] : []), "shortcuts",
  ].map(command));
  const screens = [
    ["environments", tr("환경변수 설정"), "sliders-horizontal", "environment variables"], ["runner", "Ride", "play", "run"],
    ["mock", "Mock Server", "server", ""], ["git", "Git", "git-branch", "commit"],
    ["spec", "OpenAPI", "braces", "swagger sync"], ["scripts", "Interceptors", "code", "scripts"],
  ];
  if (here) for (const [kind, name, icon, words] of screens)
    items.push(opens(kind, null, here, { name, icon, words, kind: tr("메뉴"), action: true, command: kind === "environments" ? kind : null }));
  // Buttons that live in other files are pressed like a person would.
  for (const [id, name, icon, words] of [
    ["networkButton", "Track", "activity", "network history"], ["announcementButton", tr("공지"), "bell", "news"],
    ["newCollection", tr("새 컬렉션"), "plus", "collection"], ["exportActiveCollection", tr("현재 컬렉션 내보내기"), "file-down", "export share"],
    ["mcpButton", tr("MCP 열기"), "server", "mcp ai agent claude codex cursor"], ["updateButton", tr("업데이트 확인"), "arrow-down", "update version"],
  ]) {
    const control = $(id);
    const inMenu = control?.closest("[popover]");
    if (control && !control.disabled && (inMenu || control.getClientRects().length))
      items.push({ key: "button|" + id, name, icon, words, kind: tr("동작"), action: true, run: () => control.click() });
  }
  if (openedRequest()) items.push({
    key: "button|layout", name: state.layout === "vertical" ? tr("응답을 오른쪽에 보기") : tr("응답을 아래에 보기"),
    icon: state.layout === "vertical" ? "panel-right" : "panel-bottom", words: "layout", kind: tr("동작"), action: true,
    run: () => document.querySelector(".layout-toggle")?.click(),
  });
  return items;
}
api.onShortcut(handleAppShortcut);
api.onSaveBeforeClose?.(() =>
  action(async () => {
    await persist();
    await api["close-after-save"]();
  }),
);
document.addEventListener("keydown", (e) => {
  if (!ready || behindDialog() || quickFindOpen()) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z" && active()?.kind === "request") {
    if (!undoesRequestEdit(document.activeElement)) return;
    e.preventDefault();
    whenFree(() => applyRequestHistory(e.shiftKey ? "redo" : "undo"));
    return;
  }
  // Fallback for keyboard events not intercepted by Electron (also useful in smoke tests).
  const shortcut = resolveShortcut({
    type: "keyDown", key: e.key, meta: e.metaKey, control: e.ctrlKey,
    shift: e.shiftKey, alt: e.altKey, code: e.code,
  });
  if (!shortcut) return;
  e.preventDefault();
  if (!e.repeat || repeats(shortcut)) handleAppShortcut(shortcut);
});
// Network panel is a separate module: pass only the entry ID over this event.
// Actual response capture and secret scrubbing happen in the Electron main process.
async function captureNetworkResponse(entryId) {
  if(!state.collections?.length)throw Error(tr("Mock 규칙을 저장할 컬렉션이 없습니다."));
  const candidate=await api["mock-candidate"](entryId);
  let chosenId=state.collections.some(col=>col.id===candidate.collectionId)
    ? candidate.collectionId : c().id;
  let editedBody=candidate.body;
  let overwriteApproved=false;
  const error=el("p",{class:"mock-message",role:"alert"});
  const summary=el("div",{class:"mock-capture-summary"});
  const overwrite=el("label",{class:"mock-capture-overwrite",
    hidden:true},
    el("input",{type:"checkbox",onChange:event=>{overwriteApproved=event.target.checked;}}),
    el("span",{text:tr("동일 경로의 기존 Mock 규칙을 덮어쓰겠습니다.")})
  );
  const source=el("p",{class:"muted",text:
    candidate.method+" "+candidate.path+" — HTTP "+candidate.status+
    " ("+candidate.contentType+")"});
  const responseEditor=textarea(editedBody,v=>{editedBody=v;error.textContent="";},
    {rows:12,class:"mock-capture-editor",spellcheck:false});
  function selected(){
    const col=state.collections.find(item=>item.id===chosenId);
    if(!col)throw Error(tr("대상 컬렉션을 선택하세요."));
    return col;
  }
  function proposed(){
    return prepareCapturedRule(selected(),candidate,editedBody);
  }
  function refresh(){
    const {rule,overwriting}=proposed();
    summary.textContent=overwriting
      ? tr`등록 경로: ${rule.method} ${rule.path} · 기존 규칙 존재`
      : tr`등록 경로: ${rule.method} ${rule.path} · 신규 규칙`;
    overwrite.hidden=!overwriting;
    overwriteApproved=false;
    overwrite.querySelector("input").checked=false;
    error.textContent="";
  }
  const picker=select(chosenId,state.collections.map(item=>[item.id,item.title]),value=>{
    chosenId=value;
    refresh();
  },{"aria-label":tr("목킹할 컬렉션")});
  const preview=button(tr("DTO 검증"),async()=>{
    try{
      const {request,rule}=proposed();
      const result=await api["mock-preview"](request,rule);
      error.textContent=tr`검증 통과: HTTP ${result.status}`;
    }catch(e){error.textContent=previewProblem(e);}
  });
  const content=el("div",{class:"mock-capture-dialog"},
    el("p",{text:tr("Network 응답을 선택한 컬렉션의 Mock 규칙으로 등록합니다. 실제 API 요청이나 기존 응답은 변경하지 않습니다.")}),
    field(tr("대상 컬렉션"),picker),
    source,
    summary,
    field(tr("응답 JSON (저장 전 편집 가능)"),responseEditor),
    el("p",{class:"hint",text:candidate.warning}),
    overwrite,
    preview,
    error
  );
  refresh();
  modal(tr("이 응답을 Mock 규칙으로"),content,async()=>{
    try {
      const col=selected();
      const {request,rule,overwriting}=proposed();
      if(overwriting&&!overwriteApproved) {
        error.textContent=tr("기존 규칙을 덮어쓰려면 확인란을 선택하세요.");
        return false;
      }
      await api["mock-preview"](request,rule);
      applyCapturedRule(col,rule);
      mark(col,{history:false});
      const runtime=await api["mock-state"]();
      let note="";
      if(runtime.enabled&&runtime.collectionId===col.id) {
        try{
          await api["mock-update"](mockServerConfig(state,col));
        }catch(e){note=tr` · 실행 중 서버 반영 실패: ${e.message}`;}
      }
      open("mock",null,col);
      status(tr`Mock 규칙을 추가했습니다. 워크스페이스 저장을 눌러 보관하세요.${note}`);
      return true;
    }catch(e) {
      error.textContent=tr`추가 실패: ${checkProblem(e)}`;
      return false;
    }
  },tr("Mock 규칙 추가"));
}
async function manageTrackProxy(){
  const runtime=await api["mock-state"]();
  state.mockServer||={port:4010,upstreams:{}};
  state.mockServer.upstreams||={};
  let collectionId=(runtime.enabled&&runtime.collectionId)||c().id;
  let port=runtime.enabled?runtime.port:Number(state.mockServer.port||4010);
  let upstream=mockUpstreamSetting(state,state.collections.find(col=>col.id===collectionId));
  const feedback=el("p",{class:"mock-message",role:"alert"});
  const address=el("code",{text:"http://127.0.0.1:"+port});
  const upstreamInput=input(upstream,value=>{upstream=value;},{placeholder:"https://api.example.com",spellcheck:false});
  const picker=select(collectionId,state.collections.map(col=>[col.id,col.title]),id=>{
    collectionId=id;
    upstream=mockUpstreamSetting(state,state.collections.find(col=>col.id===id));
    upstreamInput.value=upstream;
  },{"aria-label":tr("Track 프록시 컬렉션")});
  const content=el("div",{class:"track-proxy-dialog"},
    el("p",{text:runtime.enabled?tr`연결 중: ${runtime.url} · ${state.collections.find(col=>col.id===runtime.collectionId)?.title||tr("알 수 없는 컬렉션")}`:tr("현재 Mock Proxy가 중지되어 있습니다.")}),
    field(tr("컬렉션 선택"),picker),
    field("Local Port",input(port,value=>{
      port=Number(value);
      address.textContent="http://127.0.0.1:"+value;
    },{type:"number",min:1024,max:65535})),
    field(tr("Upstream URL (기본 {{baseUrl}})"),upstreamInput),
    field(tr("Track 연결 주소"),address),
    el("div",{class:"actions"},
      button(tr("주소 복사"),()=>action(async()=>{
        await api.copy("http://127.0.0.1:"+port);
        feedback.textContent=tr("프록시 주소를 복사했습니다.");
      })),
      runtime.enabled?button(tr("연결 해제"),()=>action(async()=>{
        await api["mock-stop"]();
        feedback.textContent=tr("Mock Proxy 연결을 해제했습니다.");
        window.dispatchEvent(new Event("free-rider:track-proxy-updated"));
      }),{class:"danger"}):null
    ),
    el("p",{class:"hint",text:tr("연결 후 추적할 앱의 API Base URL을 위 로컬 주소로 설정하세요. Mock 규칙은 응답을 대체하고 나머지는 Upstream으로 전달됩니다. 기록의 인증정보는 제거되므로 Track에서 코스에 추가할 때는 저장된 원본 요청을 사용합니다.")}),
    feedback
  );
  modal(tr("Track · Mock Proxy 연결"),content,async()=>{
    try{
      const col=state.collections.find(item=>item.id===collectionId);
      if(!col)throw Error(tr("컬렉션을 선택하세요."));
      const next=await api["mock-start"]({...mockServerConfig(state,col),port,upstream});
      state.mockServer.port=port;
      state.mockServer.upstreams[col.id]=upstream;
      mark(col,{history:false});
      window.dispatchEvent(new Event("free-rider:track-proxy-updated"));
      status(tr`Track Mock Proxy 연결: ${next.url}`);
      return true;
    }catch(e){feedback.textContent=e.message;return false;}
  },tr("연결 / 설정 적용"));
}

async function addTrackEntryToCourse(entryId){
  const history=await api["network-history"]();
  const entry=history.find(item=>item.id===entryId);
  if(!entry)throw Error(tr("Track 기록을 찾을 수 없습니다."));
  const col=state.collections.find(item=>item.id===entry.collectionId)||c();
  if(!col)throw Error(tr("컬렉션을 찾을 수 없습니다."));
  const target=new URL(entry.request?.url||"");
  const matched=matchRequest(col,{
    method:entry.request?.method,
    path:target.pathname,
    requestId:entry.requestId
  });
  if(!matched)throw Error(tr("일치하는 저장된 HTTP 요청이 없습니다. 먼저 컬렉션에 엔드포인트를 추가하세요."));
  const courses=rides(col);
  let chosen=activeRide(col).id;
  modal(tr("Track → 코스에 추가"),el("div",{},
    el("p",{text:tr`${matched.method} ${target.pathname} 요청을 코스에 삽입합니다.`}),
    field(tr("대상 코스"),select(chosen,courses.map(course=>[course.id,course.name]),v=>{chosen=v;})),
    el("p",{class:"hint",text:tr("Track의 마스킹된 요청을 복제하지 않고 컬렉션의 저장된 요청을 참조합니다.")})
  ),()=>{
    insertRideStep(col,chosen,matched.id);
    mark(col,{history:false});
    render();
    status(tr("Track 요청을 코스에 추가했습니다."));
    return true;
  },tr("코스에 추가"));
}
window.addEventListener("free-rider:track-connect-proxy",()=>{
  void action(manageTrackProxy);
});
window.addEventListener("free-rider:track-add-to-ride",event=>{
  void action(()=>addTrackEntryToCourse(event.detail?.entryId));
});
window.addEventListener("free-rider:mock-from-network",event=>{
  void action(()=>captureNetworkResponse(event.detail?.entryId));
});

function showLoadError(error) {
  modal(
    tr("저장된 작업 공간을 열지 못했습니다"),
    el("div", {},
      el("p", { text: tr("지금 보이는 것은 빈 기본 화면이고, 저장된 컬렉션은 파일에 그대로 있습니다. 키체인 접근을 거부했다면 허용한 뒤 다시 시도하세요.") }),
      el("p", { class: "hint", text: tr("이 상태에서 새로 저장하면 원본 파일을 workspace.enc.unreadable-… 이름으로 먼저 복사해 둡니다.") }),
      el("p", { class: "hint", text: error.message }),
    ),
    async () => {
      $("dialog").close();
      await loadWorkspace();
      return false; // loadWorkspace may have opened this dialog again.
    },
    tr("다시 시도"),
  );
}
function showDrawError(error) {
  modal(
    tr("마지막에 보던 탭을 열지 못했어요"),
    el("div", {},
      el("p", { text: tr("저장한 작업은 그대로 있어요. 왼쪽 목록에서 다른 요청을 골라 이어서 쓸 수 있어요.") }),
      el("p", { class: "hint", text: tr("더 새 버전에서 만든 탭일 수 있어요. 앱을 업데이트한 뒤 다시 열어 보세요.") }),
      el("p", { class: "hint", text: error.message }),
    ),
    () => true,
    tr("닫기"),
  );
}
// What the page starts with, and shows when the stored workspace cannot be read.
const emptyWorkspace = structuredClone(state);
function applyWorkspace(saved) {
  if (!Array.isArray(saved.collections)) throw Error(tr("작업 공간 파일의 형식이 올바르지 않아요."));
  const legacyInterceptors = saved.globalScripts;
  saved.collections.forEach((col) => {
    if (!col.interceptors && legacyInterceptors)
      col.interceptors = structuredClone(legacyInterceptors);
    normalize(col);
  });
  delete saved.globalScripts;
  saved.selectedEnvironments ||= {};
  saved.tabs ||= [];
  saved.layout ||= "vertical";
  state = saved;
  collapsed = new Set(state.collapsed || []);
}
function drawWorkspace() {
  if (state.collections.length) {
    state.activeCollection ||= state.collections[0].id;
    if (!state.activeTab) open("overview");
    else render();
  } else {
    state.activeCollection = null;
    state.activeTab = null;
    render();
  }
}
async function loadWorkspace() {
  ready = false;
  // In turn, so that what an AI tool saves meanwhile is taken over afterwards.
  const { loadError, drawError } = await takeTurn(readWorkspace);
  // From here on a save is taken from this page, and a command that waited for it runs.
  await api["workspace-ready"]?.(!loadError);
  if (loadError) return showLoadError(loadError);
  if (drawError) showDrawError(drawError);
  else await action(findConcurrent);
  void reconnectRepositories();
}
// Requests that were going out when the page was opened again: shown, so that they can be stopped.
async function findConcurrent() {
  const found = await api["concurrent-current"]?.();
  if (!found) return;
  const col = state.collections.find((item) => item.id === found.collectionId), r = col?.requests.find((item) => item.id === found.requestId);
  if (r && (r.type || "http") === "http") {
    takeOverConcurrent(col.id + r.id, found.run);
    return open("request", r.id, col);
  }
  // The request was never saved, so there is no place to show them in.
  await api["concurrent-stop"](found.run.id);
  status(tr("보내던 요청이 저장돼 있지 않아서 동시 요청을 멈췄어요."));
}
async function readWorkspace() {
  let loadError = null, drawError = null;
  try {
    seenRevision = await api["workspace-revision"]?.();
    const saved = await api["workspace-load"]();
    if (saved) applyWorkspace(saved);
  } catch (error) {
    loadError = error;
    state = structuredClone(emptyWorkspace);
  }
  try {
    drawWorkspace();
  } catch (error) {
    try {
      // Mostly one open tab this version cannot show. The rest of the work is there.
      state.activeTab = null;
      render();
      drawError = error;
    } catch {
      loadError ||= error;
      state = structuredClone(emptyWorkspace);
      // Whatever happens here, the page must answer and say why.
      try { drawWorkspace(); } catch (last) { console.error(last); }
    }
  }
  rememberSaved();
  ready = true;
  for (const node of document.body.children) node.inert = isHeld();
  return { loadError, drawError };
}
// An AI tool changed the saved workspace. What it changed is put into the one on
// screen; what the person changed or is typing stays (merge-saved.mjs).
let composing = false;
document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", () => { composing = false; });
async function mergeFromFile() {
  const revision = await api["workspace-revision"]();
  const saved = await api["workspace-load"]({ peek: true });
  if (!Array.isArray(saved?.collections)) throw Error(tr("저장된 작업 공간을 다시 읽지 못했어요."));
  const theirs = saved.collections.map(normalize);
  // Drawing the page again would end a Korean letter that is still being put together.
  while (composing) await new Promise((resolve) => document.addEventListener("compositionend", resolve, { once: true }));
  const parts = [...savedCollections].map(([id, text]) => [id, JSON.parse(text)]);
  // From here to the end nothing waits, so no key can fall in between.
  const changed = mergeSaved({ state, drafts, base: new Map(parts.map(([id, [col]]) => [id, col])), theirs });
  for (const id of changed.requests) requestHistory.discard(...JSON.parse(id));
  for (const id of [...changed.collections, ...changed.removed]) syncReviews.delete(id);
  const selected = JSON.stringify(state.selectedEnvironments);
  mergeObject(state.selectedEnvironments, savedSelection, saved.selectedEnvironments || {});
  const mockServer = parts.length ? parts[0][1][1] ?? undefined : state.mockServer;
  rememberSaved({ collections: theirs, mockServer, selectedEnvironments: saved.selectedEnvironments });
  seenRevision = revision;
  const exists = (tab) => {
    const col = state.collections.find((item) => item.id === tab.cid);
    return col && (tab.kind !== "request" || col.requests.some((item) => item.id === tab.id));
  };
  state.tabs = state.tabs.filter(exists);
  if (!state.collections.some((col) => col.id === state.activeCollection)) state.activeCollection = state.collections[0]?.id || null;
  if (!active()) state.activeTab = state.tabs.length ? key(state.tabs.at(-1)) : null;
  const marked = countUnsaved();
  if (!state.activeTab && c()) open("overview");
  else if (changed.any || selected !== JSON.stringify(state.selectedEnvironments)) render();
  await marked;
  return changed;
}
async function takeSavedWorkspace() {
  // Without holding the page still: putting it together is one step, and typing goes on.
  const changed = await takeTurn(async () =>
    await api["workspace-revision"]() === seenRevision ? null : mergeFromFile());
  if (!changed) return;
  if (changed.added.size) void reconnectRepositories();
  const running = await api["mock-state"]();
  const mocked = running.enabled && state.collections.find((col) => col.id === running.collectionId);
  if (mocked && !running.scenarioLocked) await syncRunningMockEnvironment(mocked);
}
api.onWorkspaceChanged?.(() => action(takeSavedWorkspace));
window.appReady = loadWorkspace();
