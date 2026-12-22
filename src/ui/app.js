import { createGitRepositoryDialog } from "./git-create.js";
import { hasSyncChanges, offerSyncCommit } from "./git-sync-commit.mjs";
import { methodPicker } from "./method-picker.js";
import { preview, applyReview } from "../modules/sync/review.mjs";
import { reviewView } from "./sync-review.js";
const syncReviews = new Map();
import { specAuthEditor } from "./spec-auth.js";
import { mockServerView, focusMockEndpoint } from "./mock-server.js";
import { ensureEndpointMockRule } from "./mock-rules.mjs";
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
import { $, el, button, input, select, textarea, field, table } from "./dom.js";
import { action, modal, status } from "./dialog.js";
import { shareNotice } from "./share-notice.mjs";
import { formatJson } from "../modules/runner/json-text.mjs";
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
  BODY_TYPES,
  DEFAULT_BASE_URL,
} from "./model.js";
import {
  collapseEntireTree,
  expandEntireTree,
  isTreeFullyCollapsed,
} from "./tree-collapse.mjs";
import { moveItem, nextTabIndex, numberedTabIndex } from "./tab-actions.mjs";
import { resolveShortcut } from "../shortcut-keys.mjs";
const api = window.client;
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
  collapsed = new Set(),
  responses = new Map(),
  executionLogs = new Map(),
  history = [],
  busy = false,
  stopRun = false,
  rideManualStop = false,
  rideStepResults = new Map(),
  rideSummaries = new Map(),
  gitInfo = new Map(),
  subtabs = new Map(),
  realtimeSessions = new Map(),
  realtimeById = new Map(),
  recentlyClosedTabs = [];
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
const savedForm = (col) => JSON.stringify([col, state.mockServer]);
function rememberSaved() {
  savedCollections = new Map(state.collections.map((col) => [col.id, savedForm(col)]));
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
    modal("요청 변경 저장", el("div", {},
      el("p", { text: request.name + "의 변경 내용을 저장할까요?" }),
      button("버리고 닫기", () => {
        drafts.discard(t.cid, t.id);
        $("dialog").close();
        refreshDirty(col);
        finishCloseTab(t);
      }, { id: "discardRequest", class: "danger" })
    ), async () => {
      await persist(t);
      drafts.discard(t.cid, t.id);
      finishCloseTab(t);
    }, "저장하고 닫기");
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
  status("다시 열 탭이 없습니다.");
}
function askName(title, initial, fn) {
  let value = initial;
  modal(
    title,
    field(
      "Name",
      input(value, (v) => (value = v), { id: "dialogName", required: true }),
    ),
    () => {
      if (!value.trim()) {
        status("Enter a name.");
        return false;
      }
      return fn(value.trim());
    },
    initial ? "Save" : "Create",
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
    ["http", "HTTP", "일반 REST / HTTP 요청"],
    ["sse", "SSE", "Server-Sent Events 스트림"],
    ["websocket", "WebSocket", "양방향 실시간 연결"],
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
    "새 요청",
    el(
      "div",
      { class: "new-request-form" },
      field(
        "요청 타입",
        el("div", { class: "request-type-select" }, typeSelect, typeDescription),
      ),
      field(
        "이름",
        input(name, (value) => (name = value), {
          id: "dialogName",
          required: true,
          placeholder: "Request name",
        }),
      ),
    ),
    () => {
      if (!name.trim()) {
        status("요청 이름을 입력하세요.");
        return false;
      }
      const r = request(group, type);
      r.name = name.trim();
      col.requests.push(r);
      mark(col);
      open("request", r.id, col);
    },
    "생성",
  );
}
function collectionMenu(col) {
  state.activeCollection = col.id;
  const actions = el(
    "div",
    { class: "actions", "data-collection-actions": col.id },
    button("New Request", () => {
      $("dialog").close();
      newRequest();
    }),
    button("New Folder", () => {
      $("dialog").close();
      newFolder(col);
    }),
    button("Rename", () => {
      askName("Rename Collection", col.title, (name) => {
        col.title = name;
        mark(col);
        render();
      });
    }),
    button("Interceptors", () => {
      $("dialog").close();
      open("scripts", null, col);
    }),
    button("OpenAPI", () => {
      $("dialog").close();
      open("spec", null, col);
    }),
    button("Ride", () => {
      $("dialog").close();
      open("runner", null, col);
    }),
    button("Mock Server", () => {
      $("dialog").close();
      open("mock", null, col);
    }),
    button("Export Collection", () => {
      $("dialog").close();
      exportCollection(col);
    }),
  );
  modal(col.title, actions, () => true, "Close");
}
function newFolder(col, parent = "") {
  askName("New Folder", "", (name) => {
    const path = parent ? parent + "/" + name : name;
    if (col.folders.some((f) => f.path === path))
      throw Error("Folder already exists.");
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
function folderMenu(col, path) {
  modal(
    path,
    el(
      "div",
      { class: "actions" },
      button("New Request", () => {
        $("dialog").close();
        state.activeCollection = col.id;
        newRequest(path);
      }),
      button("New Folder", () => {
        $("dialog").close();
        newFolder(col, path);
      }),
      button("Folder Settings", () => {
        $("dialog").close();
        open("folder", path, col);
      }),
    ),
    () => true,
    "Close",
  );
}
function updateTreeCollapseControl(search = "") {
  const control = $("toggleTreeCollapse");
  if (!control) return;
  const fullyCollapsed = isTreeFullyCollapsed(state.collections, collapsed);
  const label = fullyCollapsed ? "모두 펼치기" : "모두 접기";
  control.disabled = !state.collections.length || Boolean(search);
  control.title = search ? "검색을 지운 뒤 모두 접기/펼치기를 사용할 수 있습니다." : label;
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
    const matches = col.requests.filter(match);
    if (search && !matches.length && !col.title.toLowerCase().includes(search))
      continue;
    const shut = collapsed.has(col.id) && !search;
    const row = el("div", {
      class: "tree-row " + (col.id === c().id ? "selected" : ""),
    });
    row.append(
      button(
        shut ? "›" : "⌄",
        () => {
          collapsed.has(col.id)
            ? collapsed.delete(col.id)
            : collapsed.add(col.id);
          renderTree();
        },
        { class: "arrow" },
      ),
      button(col.title, () => open("overview", null, col), {
        class: "tree-label",
      }),
      button("⋯", () => collectionMenu(col), {
        class: "more",
        title: "Collection actions",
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
            closed ? "›" : "⌄",
            () => {
              collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
              renderTree();
            },
            { class: "arrow" },
          ),
          button(
            name,
            () => {
              collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
              renderTree();
            },
            { class: "tree-label" },
          ),
          button("⋯", () => folderMenu(col, p), {
            class: "more",
            title: "Folder actions",
          }),
        );
        root.append(r);
        if (!closed) draw(child, p, depth + 1);
      }
      for (const req of n.requests) {
        const r = el("div", {
          class:
            "tree-row " +
            (active()?.id === req.id && active()?.cid === col.id
              ? "selected"
              : ""),
        });
        r.style.paddingLeft = depth * 14 + 12 + "px";
        const b = button("", () => open("request", req.id, col), {
          class: "tree-label",
          title: req.url,
        });
        b.append(
          requestBadge(req),
          el("span", { text: req.name + (req.removed ? " ⚠" : "") }),
        );
        r.append(b);
        root.append(r);
      }
    }
    draw(tree);
  }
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
  if (t.kind === "request") {
    const r = col.requests.find((r) => r.id === t.id);
    return r?.name || "Request";
  }
  return {
    overview: "⬡ Collection",
    environments: "▤ Environments",
    spec: "♧ API Specs",
    runner: "▷ Ride",
    mock: "▧ Mock Server",
    git: "⑂ Git",
    scripts: "⚡ Interceptors",
    folder: "▱ " + t.id,
  }[t.kind];
}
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

function renderTabs() {
  const root = $("workTabs");
  root.replaceChildren();
  for (const t of state.tabs) {
    const col = state.collections.find((c) => c.id === t.cid);
    if (!col) continue;
    const tab = el("div", {
      class: "work-tab " + (key(t) === state.activeTab ? "active" : ""),
      role: "tab",
      tabIndex: 0,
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
    if (t.kind === "request") {
      const r = col.requests.find((r) => r.id === t.id);
      tab.append(requestBadge(r));
    }
    tab.append(el("span", { class: "label", text: tabTitle(t) }));
    if (t.kind === "request" ? col.requests.some(r => r.id === t.id && drafts.changed(t.cid, r)) : dirty.has(t.cid))
      tab.append(
        el("span", {
          class: "dirty-dot",
          text: "●",
          title: "저장하지 않은 변경",
        }),
      );
    tab.append(
      button(
        "×",
        (e) => {
          e.stopPropagation();
          closeTab(t);
        },
        { class: "close", title: "Close tab" },
      ),
    );
    root.append(tab);
  }
  root.append(
    button("＋", () => c() ? newRequest() : $("newCollection").click(), {
      class: "new-request-tab",
      title: c() ? "새 요청" : "새 컬렉션",
      "aria-label": c() ? "새 요청 탭 추가" : "새 컬렉션 만들기",
    }),
  );
}
function render() {
    renderTree();
    renderTabs();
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
    $("activeTitle").textContent = col?.title || "컬렉션 없음";
    const es = $("environmentSelect");
    if (!col) {
      es.replaceChildren();
      es.disabled = true;
      $("branchStatus").textContent = "";
      state.activeCollection = null;
      state.activeTab = null;
      $("view").replaceChildren(
        el(
          "div",
          { class: "view-inner" },
          el("h2", { text: "컬렉션이 없습니다" }),
          el("p", {
            class: "muted",
            text: "새 컬렉션을 만들거나 기존 컬렉션 파일을 가져오세요.",
          }),
          button("새 컬렉션 만들기", () => $("newCollection").click(), {
            class: "primary",
          }),
        ),
      );
      return;
    }
    es.disabled = false;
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
          { class: "view-inner" },
          el("h2", { text: "Your workspace" }),
          button("Open collection overview", () => open("overview")),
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
        ["overview", "Overview"],
        ["headers", "Headers"],
        ["vars", "Vars"],
        ["auth", "Auth"],
        ["presets", "Presets"],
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
          current === "headers" ? "Collection Headers" : "Collection Variables",
      }),
      el("p", {
        class: "muted",
        text: "Inherited by requests in this collection. Request values take precedence.",
      }),
      kv(col, current, col),
    );
    return root;
  }
  if (current === "auth") {
    root.append(
      el("h2", { text: "Collection Authentication" }),
      authEditor(col, col, false),
    );
    return root;
  }
  if (current === "presets") {
    root.append(
      el("h2", { text: "Collection Presets" }),
      field(
        "Default environment",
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
        text: "Used when there is no recently selected environment.",
      }),
    );
    return root;
  }
  const left = el("div", {}, el("h1", { text: "⬡  " + col.title }));
  const items = [
    [
      "▱",
      "Location",
      gitInfo.get(col.id)?.root || "Local workspace",
      "Connect Git folder",
      () => open("git"),
    ],
    [
      "◇",
      "Version",
      dirty.has(col.id) ? "Unsaved changes" : "All changes saved",
      "Save workspace",
      save,
    ],
    [
      "◎",
      "Environments",
      col.environments.length +
        " collection environment" +
        (col.environments.length === 1 ? "" : "s"),
      "Configure environments",
      () => open("environments"),
    ],
    [
      "API",
      "Requests",
      col.requests.length + " requests in this collection",
      "Ride",
      () => open("runner"),
    ],
    [
      "⑂",
      "Share",
      "Share requests and variable names with your team",
      "Export collection",
      () => exportCollection(col),
    ],
    [
      "⚡",
      "Interceptors",
      col.interceptors?.enabled
        ? "Enabled for this collection"
        : "Disabled",
      "Configure interceptors",
      () => open("scripts", null, col),
    ],
    [
      "♧",
      "OpenAPI",
      col.source || "No specification URL connected",
      "Import or synchronize",
      () => open("spec"),
    ],
  ];
  for (const [icon, title, desc, link, fn] of items)
    left.append(
      el(
        "div",
        { class: "overview-item" },
        el("div", { class: "overview-icon", text: icon }),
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
    el("h2", { text: "▧  Documentation" }),
    el("p", {
      text:
        col.description ||
        "Keep the context of your API next to the requests your team uses every day.",
    }),
    el("h3", { text: "Overview" }),
    el("p", {
      text: "Organize related endpoints in folders, choose an environment, and send your first request.",
    }),
    el(
      "ul",
      {},
      [
        "Import an OpenAPI document from a file or URL.",
        "Set baseUrl and credentials in Environments.",
        "Use {{variables}} in URLs, headers, authentication and request bodies.",
      ].map((text) => el("li", { text })),
    ),
    el("h3", { text: "Authentication & workflows" }),
    el("p", {
      text: "Set shared authentication on the collection or folder. Requests can inherit it, override it, or use no authentication.",
    }),
    el(
      "ul",
      {},
      [
        "Extract response values in the request Vars tab.",
        "Run login before protected requests in Ride.",
        "Build repeatable API scenarios in Ride.",
      ].map((text) => el("li", { text })),
    ),
    el("h3", { text: "Collaboration" }),
    el("p", {
      text: "OpenAPI sync keeps your edited request values. Export a collection or commit it from the Git tab to share changes.",
    }),
    button(
      "Edit documentation",
      () => {
        let value = col.description || "";
        modal(
          "Collection Documentation",
          textarea(value, (v) => (value = v), {
            class: "collection-description",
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
    ...(inherit ? [["inherit", "Inherit from parent"]] : []),
    ["none", "No Auth"],
    ["bearer", "Bearer Token"],
    ["basic", "Basic Auth"],
  ];
  wrap.append(
    field(
      "Auth Type",
      select(
        value.type,
        options,
        (v) => {
          target.authConfig = { ...value, type: v };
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
        text: "Uses authentication from the nearest folder or collection.",
      }),
    );
  if (value.type === "bearer")
    authField("Token", "token", "{{token}}", "password");
  if (value.type === "basic") {
    authField("Username", "username", "{{username}}");
    authField("Password", "password", "{{password}}", "password");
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
        ["overview", "Overview"],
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
    el("h2", { text: "▱  " + path }),
  );
  if (current === "auth") root.append(authEditor(f, col));
  else if (["vars", "headers"].includes(current))
    root.append(kv(f, current, col));
  else
    root.append(
      el("p", {
        class: "muted",
        text: "Folder settings are inherited by requests and nested folders.",
      }),
      button("New Request", () => newRequest(path)),
      button("Rename Folder", () =>
        askName("Rename Folder", path, (name) => {
          if (col.folders.some((x) => x !== f && x.path === name))
            throw Error("Folder already exists.");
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
    idle: "대기",
    connecting: "연결 중",
    open: "연결됨",
    reconnecting: "재연결 중",
    error: "오류",
    closed: "종료",
  }[session.status] || session.status;
}

function realtimeEventElement(event, kind) {
  const item = el("li", {
    class: "realtime-request-event type-" + event.type,
  });
  const direction =
    event.type === "sent" ? "→" : event.type === "message" ? "←" : "●";
  const label =
    kind === "sse" && event.type === "message" && event.event
      ? event.event
      : event.type;
  item.append(
    el(
      "div",
      { class: "realtime-request-event-meta" },
      el("time", {
        text: new Date(event.at || Date.now()).toLocaleTimeString(),
      }),
      el("span", { class: "realtime-direction", text: direction }),
      el("span", { class: "realtime-event-type", text: label }),
      event.bytes
        ? el("span", {
            class: "realtime-event-bytes",
            text: Number(event.bytes).toLocaleString() + " B",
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
    body = event.message || "연결 오류";
  } else if (event.type === "open") {
    body = event.status
      ? "HTTP " + event.status
      : event.protocol
        ? "protocol " + event.protocol
        : "연결됨";
  } else if (event.type === "reconnecting") {
    body = (event.retry || 3000) + "ms 후 다시 연결";
  } else if (event.type === "closed") {
    body = event.reason || "연결 종료";
  }
  if (body) item.append(el("pre", { text: body }));
  return item;
}

function realtimeRoot(key) {
  return [...document.querySelectorAll("[data-realtime-key]")].find(
    (node) => node.dataset.realtimeKey === key,
  );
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
  if (connectButton)
    connectButton.textContent = session.id ? "연결 끊기" : "연결";
  if (sendButton) sendButton.disabled = !session.connected;
  if (countNode) {
    const count = session.events.filter((item) =>
      ["message", "sent"].includes(item.type),
    ).length;
    countNode.textContent =
      count.toLocaleString() +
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
    session.status = "closed";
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
    status(r.name + " 연결을 시작했습니다.");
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
    throw Error("WebSocket 연결이 열려 있지 않습니다.");
  await api["realtime-send"](session.id, session.message);
  session.message = "";
  const composer = realtimeRoot(session.key)?.querySelector(
    "[data-role='realtime-message']",
  );
  if (composer) composer.value = "";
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
  const saveButton = button(
    "",
    () => saveRequest({ cid: col.id, kind: "request", id: r.id }),
    {
      class: "request-save",
      title: "요청 저장 · ⌘S",
      "aria-label": "현재 요청 저장",
    },
  );
  saveButton.append(
    el("span", { "data-lucide": "save" }),
    el("span", { text: "저장" }),
  );
  root.append(
    el(
      "div",
      { class: "request-heading" },
      el("span", { text: col.title + " / " + (r.group || "Requests") }),
      el("strong", { text: r.name }),
      requestBadge(r),
      el(
        "div",
        { class: "request-heading-actions" },
        saveButton,
        button("⋯", () => requestMenu(col, r), {
          class: "request-menu",
          title: "Request actions",
          "aria-label": "요청 메뉴",
        }),
      ),
    ),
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
        session.id ? "연결 끊기" : "연결",
        () => action(() => toggleRealtimeConnection(col, r)),
        {
          class: "realtime-connect-button",
          "data-role": "realtime-connect",
          title: "연결 전환 · ⌘Enter",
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
        text: "컬렉션·폴더 헤더와 인증 설정을 상속한 뒤 SSE 연결에 적용합니다.",
      }),
    );
  }
  if (current === "auth") content.append(authEditor(r, col));
  if (current === "vars") {
    content.append(
      kv(r, "vars", col),
      el("p", {
        class: "hint",
        text: "환경변수와 함께 URL·쿼리·헤더·인증 값의 {{variables}}를 해석합니다.",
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
        text: "현재 WebSocket transport는 사용자 정의 handshake 헤더를 지원하지 않습니다. 인증이 필요하면 쿼리 파라미터나 subprotocol을 사용하세요.",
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
        " 자동 재연결",
      ),
      el("p", {
        class: "hint",
        text:
          r.type === "sse"
            ? "서버가 retry 값을 보내면 해당 재연결 간격을 우선합니다."
            : "비정상 종료 시 저장된 연결 설정으로 다시 연결합니다.",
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
          "aria-label": "Request documentation",
          placeholder: "이 실시간 요청의 용도와 이벤트 계약을 기록하세요…",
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
            .length.toLocaleString() +
          (r.type === "sse" ? " events" : " messages"),
      }),
      button(
        session.paused ? "이어보기" : "일시정지",
        () => {
          session.paused = !session.paused;
          render();
        },
        { class: "text-button" },
      ),
      button(
        "비우기",
        () => {
          session.events = [];
          render();
        },
        { class: "text-button" },
      ),
    ),
    log,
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
            "aria-label": "WebSocket 메시지",
            placeholder: '{ "type": "subscribe" }',
            onKeydown: (event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                action(() => sendRealtimeMessage(col, r));
              }
            },
          },
        ),
        button(
          "보내기",
          () => action(() => sendRealtimeMessage(col, r)),
          {
            class: "primary",
            disabled: !session.connected,
            "data-role": "realtime-send",
            title: "메시지 보내기 · ⌘Enter",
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
  if(!target)throw Error("Mock 대상 요청을 찾을 수 없습니다.");
  // Keep the API operation and Mock route in sync if the user has an
  // unsaved method or URL edit. Save the request, not unrelated tabs.
  if(drafts.changed(col.id,target)){
    await persist({cid:col.id,kind:"request",id:target.id});
    drafts.discard(col.id,target.id);
  }
  const {method,path,created}=ensureEndpointMockRule(col,target);
  mark(col,{history:false});
  let note="";
  const running=await api["mock-state"]().catch(()=>null);
  if(running?.enabled && running.collectionId===col.id){
    try {
      await api["mock-update"](mockServerConfig(state,col));
    }catch(error){note=" · 실행 서버 반영 실패: "+error.message;}
  }
  focusMockEndpoint(col.id,method,path);
  open("mock",null,col);
  status((created?"Mock 규칙을 만들었습니다.":"Mock 규칙을 열었습니다.")+
    " 변경사항을 저장하세요."+note);
}

function requestView(col, r) {
  if (!r) return el("p", { text: "Request no longer exists." });
  r = drafts.get(col.id, r);
  requestHistory.ensure(col.id, r.id, r);
  if ((r.type || "http") !== "http") return realtimeRequestView(col, r);
  const id = col.id + r.id,
    current = subtabs.get(id) || "params";
  const root = el("div", { class: "request-view", "data-view": "request" });
  root.append(
    el(
      "div",
      { class: "request-heading" },
      el("span", { text: col.title + " / " + (r.group || "Requests") }),
      el("strong", { text: r.name }),
      openApiBadge(r),
      r.removed
        ? el("span", { class: "pill", text: "Removed from specification" })
        : null,
      el(
        "div",
        { class: "request-heading-actions" },
        button("Mocking",()=>action(()=>quickMockRequest(col,r)),{
          class:"request-mock-button",
          title:"이 엔드포인트의 Mock 규칙을 만들거나 편집",
          "aria-label":"현재 엔드포인트 Mocking",
        }),
        (() => {
          const saveButton = button("", () =>
            saveRequest({ cid: col.id, kind: "request", id: r.id }), {
            class: "request-save",
            title: "요청 저장 · ⌘S",
            "aria-label": "현재 요청 저장",
          });
          saveButton.append(
            el("span", { "data-lucide": "save" }),
            el("span", { text: "저장" }),
          );
          return saveButton;
        })(),
        button("⋯", () => requestMenu(col, r), {
          class: "request-menu",
          title: "Request actions",
          "aria-label": "요청 메뉴",
        }),
      ),
    ),
  );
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
        id: "requestUrl", placeholder: "Enter URL or paste cURL",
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
            status("cURL을 가져왔습니다. 요청 설정을 확인하고 Send를 누르세요.");
          });
        },
      },
    ),
    button(
      busy ? "Cancel" : "Send",
      () =>
        busy
          ? action(() => {
              stopRun = true;
              return api.cancel();
            })
          : sendRequest(col, r),
      { id: "sendRequest", title: "Send request · ⌘Enter" },
    ),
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
          text: "Collection and folder headers are inherited. Matching request headers override them.",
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
          BODY_TYPES.filter(([value]) => value !== "multipart"),
          (v) => {
            r.bodyType = v;
            mark(col);
            render();
          },
        ),
        r.bodyType === "form-urlencoded"
          ? null
          : button(
              "Format JSON",
              () =>
                action(() => {
                  try {
                    r.body = formatJson(r.body);
                  } catch (e) {
                    throw Error("JSON 문법 오류가 있어 정리하지 못했습니다. " + e.message);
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
          text: "application/x-www-form-urlencoded · 값은 그대로 입력하세요. 보낼 때 URL 인코딩하고, Content-Type 헤더를 직접 넣지 않았다면 자동으로 붙여요.",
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
      el("h3", { text: "Request variables" }),
      kv(r, "vars", col),
      el("h3", { text: "Post-response extraction" }),
      el("p", {
        class: "hint",
        text: "Map a runtime variable to a JSON response path, e.g. token → data.accessToken.",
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
          { key: "key", label: "Variable name" },
          { key: "value", label: "Response JSON path" },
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
          "aria-label": "Request documentation",
          placeholder: "Describe this request…",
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
      "aria-label": "Resize request and response",
    });
  split.append(divider, responsePane);
  divider.onpointerdown = (e) => {
    divider.setPointerCapture(e.pointerId);
    const rect = split.getBoundingClientRect();
    divider.onpointermove = (move) => {
      const pct =
        state.layout === "vertical"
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
function requestMenu(col, r) {
  modal(
    r.name,
    el(
      "div",
      { class: "actions" },
      button("Rename", () =>
        askName("Rename Request", r.name, (name) => {
          r.name = name;
          mark(col);
          render();
        }),
      ),
      button("Duplicate", () => {
        const copy = structuredClone(r);
        copy.id = crypto.randomUUID();
        copy.name += " copy";
        copy.manual = true;
        delete copy.baseline;
        col.requests.push(copy);
        mark(col);
        $("dialog").close();
        open("request", copy.id, col);
      }),
      button("Move to folder", () => {
        let value = r.group || "";
        modal(
          "Move Request",
          field(
            "Folder path (empty for collection root)",
            input(value, (v) => (value = v)),
          ),
          () => {
            r.group = value.trim();
            mark(col);
            render();
          },
        );
      }),
      button(
        "Delete",
        () => {
          modal(
            "Delete Request",
            el("p", { text: "Delete " + r.name + " from this collection?" }),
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
            "Delete",
          );
        },
        { class: "danger" },
      ),
    ),
    () => true,
    "Close",
  );
}
function logExecution(id, level, message) {
  const entries = executionLogs.get(id) || [];
  entries.push({at:new Date().toLocaleTimeString(), level, message});
  executionLogs.set(id, entries.slice(-100));
}
function responseView(col, r) {
  const id = col.id + r.id,
    res = responses.get(id),
    tab = subtabs.get(id + "response") || "body",
    root = el("div", { class: "response-pane" });
  const tools = el(
    "div",
    { class: "response-tools" },
    el("span", {
      class: "metrics " + (res?.status >= 400 ? "error" : ""),
      text: res
        ? `${res.status || "Error"} · ${res.elapsed || 0} ms · ${(res.bytes || 0).toLocaleString()} B`
        : "",
    }),
    button(
      state.layout === "vertical" ? "◫" : "⬒",
      () => {
        state.layout = state.layout === "vertical" ? "horizontal" : "vertical";
        render();
      },
      { title: "Toggle horizontal / vertical split" },
    ),
    button("Copy", () => action(() => api.copy(res?.body || "")), {
      disabled: !res,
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
          ...(r.openapi || Object.keys(r.responses || {}).length
            ? [["schema", "Schema"]]
            : []),
          ["history", "History"],
          ["console", "콘솔"],
        ],
        tab,
        (v) => {
          subtabs.set(id + "response", v);
          render();
        },
      ),
      tools,
    ),
  );
  if (tab === "console") {
    const entries = executionLogs.get(id) || [];
    root.append(button("콘솔 지우기", () => {executionLogs.delete(id); render();}, {class:"clear-console"}));
    if (!entries.length) root.append(el("p",{class:"hint",text:"실행 로그가 없습니다."}));
    root.append(...entries.map(entry => el("div", {
      class:"execution-log " + entry.level,
      text:entry.at + "  " + entry.level.toUpperCase() + "  " + entry.message
    })));
    return root;
  }
  if (tab === "history") {
    const entries = history.filter((h) => h.id === id);
    root.append(
      ...entries.map((h) =>
        el("div", {
          class: "history-entry",
          text: `${h.at}  ${h.method}  ${h.status}  ${h.elapsed} ms`,
        }),
      ),
    );
    if (!entries.length)
      root.append(
        el("div", {
          class: "empty-response",
          text: "No requests sent in this session.",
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
        text: "Send a request to view the response　⌘ ↵",
      }),
    );
    return root;
  }
  if (res.error && (tab === "body" || tab === "headers")) {
    root.append(el("div", {class:"empty-response",text:"수신한 응답이 없습니다. 콘솔에서 실행 오류를 확인하세요."}));
    return root;
  }
  let text =
    tab === "headers" ? JSON.stringify(res.headers, null, 2) : res.body;
  try {
    if (tab === "body") text = formatJson(text);
  } catch {}
  root.append(el("pre", { class: "response-body", text }));
  return root;
}
async function sendRequest(
  col,
  r,
  fromRunner = false,
  fixedEnvironment = null,
  fixedInterceptors = null,
) {
  if (!fromRunner) r = drafts.get(col.id, r);
  if ((r.type || "http") !== "http") {
    if (fromRunner)
      throw Error("실시간 요청은 Ride에서 실행할 수 없습니다.");
    return toggleRealtimeConnection(col, r);
  }
  if (busy && !fromRunner) return;
  const environment = structuredClone(fixedEnvironment || env(col));
  if (!fromRunner) {
    busy = true;
    render();
  }
  logExecution(col.id + r.id, "info", r.method + " 요청 시작 · 환경 " + environment.name);
  status("Sending " + r.name + "…");
  let result;
  try {
    const ready = structuredClone(r);
    if (ready.bodyType === "none") ready.body = "";
    if (
      ready.bodyType === "json" &&
      ready.body &&
      !rowList(ready.headers).some(
        (h) => h.key.toLowerCase() === "content-type",
      )
    ) {
      ready.headers = [
        ...rowList(ready.headers),
        { key: "Content-Type", value: "application/json", enabled: true },
      ];
    }
    result = await api.send(ready, environment, col, structuredClone(fixedInterceptors || col.interceptors || {}));
    for(const line of result.logs || []) logExecution(col.id+r.id,"info",line);
    if(result.scriptError) {logExecution(col.id+r.id,"error",result.scriptError);subtabs.set(col.id+r.id+"response","console");}
    logExecution(col.id + r.id, "info", "HTTP " + result.status + " · " + result.elapsed + " ms");

    status(
      `${r.name}: ${result.status}${result.variables.length ? " · Captured " + result.variables.join(", ") : ""}`,
    );
  } catch (e) {
    const message = e.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error|TypeError):\s*/, "");
    result = { status: 0, body: "", error: message, headers: {}, elapsed: 0 };
    logExecution(col.id + r.id, "error", message);
    subtabs.set(col.id + r.id + "response", "console");
    status("요청 실행 실패 · 콘솔을 확인하세요.");
  }
  responses.set(col.id + r.id, result);
  history.unshift({
    id: col.id + r.id,
    at: new Date().toLocaleTimeString(),
    method: r.method,
    status: result.status,
    elapsed: result.elapsed,
  });
  history = history.slice(0, 100);
  if (!fromRunner) busy = false;
  render();
  return result;
}
function scriptsView(col) {
  const interceptors = col.interceptors ||= {enabled:false,before:"",after:""};
  const root=el("div",{class:"view-inner","data-view":"scripts"});
  root.append(el("h2",{text:"Collection Interceptors"}),
    el("p",{class:"muted",text:"이 컬렉션의 단일 요청과 컬렉션 실행에만 적용합니다. Before Request는 전송 직전, After Response는 응답 수신 뒤 실행합니다."}),
    el("label",{},el("input",{type:"checkbox",checked:interceptors.enabled,onChange:e=>{interceptors.enabled=e.target.checked;mark(col);}})," 활성화"),
    field("Before Request · req, ctx",textarea(interceptors.before,v=>{interceptors.before=v;mark(col);},{"aria-label":"Before Request Interceptor",placeholder:'req.headers.set("Authorization", "Bearer " + ctx.vars.get("accessToken"));'})),
    field("After Response · req, res, ctx",textarea(interceptors.after,v=>{interceptors.after=v;mark(col);},{"aria-label":"After Response Interceptor",placeholder:'if (res.status === 200) ctx.vars.set("accessToken", res.json().accessToken);'})),
    el("pre",{class:"code-block",text:`req.method / req.url / req.body
req.headers.get / set / delete
res.status / res.headers.get / res.text() / res.json()
ctx.env.get("KEY")
ctx.vars.get / set / delete
ctx.log("실행 로그")`}),
    button("저장",()=>save(),{class:"primary"}),
    el("p",{class:"hint",text:"Interceptor 로그는 요청의 콘솔에서 확인합니다. 파일·셸·직접 네트워크 API는 제공하지 않습니다."}));
  return root;
}
// Keep an active Mock Proxy aligned with the selected collection environment.
async function syncRunningMockEnvironment(col){
  try{
    const runtime=await api["mock-state"]();
    if(runtime.enabled && runtime.collectionId===col.id)
      await api["mock-update"](mockServerConfig(state,col));
  }catch(error){status("Mock Upstream 갱신 실패: "+error.message);}
}
function environments(col) {
  const root = el("div", { class: "view-inner", "data-view": "environments" }),
    current = env(col);
  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: "환경변수" }),
      button(".env 파일 연결", () => action(async () => {
        const file=await api["env-connect"](); if(!file) return;
        let linked=col.environments.find(e=>e.file?.path===file.path);
        if(!linked) {
          linked={id:crypto.randomUUID(),name:file.name,values:file.values,file};
          col.environments.push(linked);
        }
        selectEnvironment(col, linked.id); mark(col); render(); void syncRunningMockEnvironment(col);
      }),{id:"connectEnvFile"}),
      el(
        "div",
        { class: "actions" },
        button("Import .env", () =>
          action(async () => {
            const values = await api["import-env"]();
            if (values) {
              Object.assign(current.values, values);
              mark(col);
              render();
            }
          }),
        ),
        button("+ Create", () =>
          askName("Create Environment", "", (name) => {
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
      el("h3", { text: "Collection" }),
      col.environments.map((e) =>
        button(
          e.name,
          () => {
            selectEnvironment(col, e.id);
            render();
            void syncRunningMockEnvironment(col);
          },
          { class: e === current ? "active" : "" },
        ),
      ),
    ),
    details = el("div");
  details.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: current.name }),
      el(
        "div",
        { class: "actions" },
        button("Rename", () =>
          askName("Rename Environment", current.name, (name) => {
            current.name = name;
            mark(col);
            render();
          }),
        ),
        button("Duplicate", () => {
          const copy = structuredClone(current);
          copy.id = crypto.randomUUID();
          copy.name += " copy";
          delete copy.file;
          col.environments.push(copy);
          selectEnvironment(col, copy.id);
          mark(col);
          render();
          void syncRunningMockEnvironment(col);
        }),
        button(
          "Delete",
          () => {
            if (col.environments.length === 1) {
              status("Keep at least one environment.");
              return;
            }
            modal(
              "Delete Environment",
              el("p", { text: "Delete " + current.name + "?" }),
              () => {
                col.environments = col.environments.filter(
                  (e) => e !== current,
                );
                mark(col);
                render();
              },
              "Delete",
            );
          },
          { class: "danger" },
        ),
      ),
    ),
  );
  if(current.file) {
    details.append(el("p",{class:"muted",text:current.file.path}),
      textarea(current.file.text,text=>{current.file.text=text;mark(col);},{"aria-label":"환경 파일 내용"}),
      el("div",{class:"actions"},
        button("편집 내용 적용",()=>action(async()=>{
          current.values=await api["env-parse"](current.file.text); mark(col);render();
          status("선택 환경에 적용했습니다. 파일 저장은 별도입니다.");
        })),
        button("파일 저장",()=>action(async()=>{
          const file=await api["env-write"](current.file.path,current.file.text,current.file.revision);
          current.file=file;current.values=file.values;mark(col);render();
        })),
        button("다시 읽기",()=>modal("환경 파일 다시 읽기",
          el("p",{text:"편집 중인 내용을 파일의 최신 내용으로 바꿉니다."}),
          async()=>{const file=await api["env-read"](current.file.path);current.file=file;current.values=file.values;mark(col);render();},
          "다시 읽기"))
      ));
  }
  let revealed = false;
  const rows = Object.entries(current.values).map(([key, value]) => ({
      key,
      value,
      enabled: true,
    })),
    area = el("div");
  function redraw() {
    area.replaceChildren(
      table(
        rows,
        columns,
        (rows) => {
          current.values = Object.fromEntries(
            rows
              .filter((r) => r.key)
              .map((r) => [r.key, r.value]),
          );
          mark(col);
        },
        { secrets: !revealed, toggles: false },
      ),
    );
    if(current.file) area.querySelectorAll("input,button,select").forEach(node=>node.disabled=true);
  }
  details.append(
    el(
      "div",
      { class: "actions" },
      button(
        "Show / hide values",
        () => {
          revealed = !revealed;
          redraw();
        },
        { class: "text-button" },
      ),
    ),
    area,
    el("p", {
      class: "hint",
      text: "Save keeps this workspace encrypted locally. Export and Git sharing include variable names with empty values. Runtime tokens are kept only for this session.",
    }),
    button("Clear runtime tokens", () =>
      action(async () => {
        await api["clear-tokens"]();
        status("Runtime tokens cleared.");
      }),
    ),
  );
  redraw();
  if(current.file) area.querySelectorAll("input,button,select").forEach(node=>node.disabled=true);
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
      el("h2", { text: "API Specifications" }),
      button("Import OpenAPI file", () =>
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
      text: "OpenAPI 3.x 파일 또는 URL을 연결하고 변경을 검토합니다.",
    }),
    field(
      "Specification URL",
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
      "↻ Synchronize",
      () =>
        action(async () => {
          if (!col.source) throw Error("Enter an OpenAPI URL.");
          status("Synchronizing specification…");
          const result = await api["sync-spec"](col.source, col.requests, auth.value());
          beginSyncReview(col, result);
        }),
      { class: "primary" },
    ),
    el("h2", { text: "Last synchronization" }),
    el("p", {
      class: "muted",
      text: col.lastSync || "No specification synchronized yet.",
    }),

  );
  if(col.syncUndo) root.append(button("직전 명세 반영 복원", () => modal(
    "직전 명세 반영 복원", el("p",{text:"요청과 실행 목록을 직전 반영 전 상태로 되돌립니다. 반영 이후의 요청 수정도 되돌아갑니다."}),
    async () => {
      if(col.requests.some(r=>drafts.changed(col.id,r))) throw Error("요청 편집을 먼저 저장하거나 버려주세요.");
      const restored=structuredClone(col);Object.assign(restored,col.syncUndo);delete restored.syncUndo;
      await saveCollectionTransaction(col,restored);
      col.requests.forEach(r=>drafts.discard(col.id,r.id));syncReviews.delete(col.id);render();
      status("직전 명세 반영을 복원했습니다.");
    }, "복원"), {id:"undoSync"}));
  if(col.sourceFile) root.append(el("div",{class:"actions"},
    el("span",{class:"muted",text:col.sourceFile}),
    button("연결한 명세 파일 다시 읽기",()=>action(async()=>{
      const result=await api["sync-spec-file"](col.sourceFile);
      beginSyncReview(col,{...result,generated:result.requests});
    }),{id:"reloadSpecFile"}),
    button("파일 연결 해제",()=>{delete col.sourceFile;mark(col);render();})));
  const pending = syncReviews.get(col.id);
  if (pending) root.append(reviewView(pending.review, (selected, choices) => action(async () => {
    if (col.requests.some(r => selected.includes(r.id) && drafts.changed(col.id,r)))
      throw Error("선택한 요청에 저장하지 않은 편집이 있습니다. 먼저 저장하거나 버린 후 다시 검토하세요.");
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
  status("변경 검토 후 반영할 엔드포인트를 선택하세요.");
}
async function saveCollectionTransaction(col,next) {
  const snapshot=structuredClone(state);
  snapshot.collections=snapshot.collections.map(c=>c.id===col.id?next:c);
  snapshot.collapsed=[...collapsed];
  snapshot.tabs=snapshot.tabs.filter(t=>t.cid!==col.id || t.kind!=="request" || next.requests.some(r=>r.id===t.id));
  const workspace=document.querySelector(".workspace");workspace.inert=true;
  try {await api["workspace-save"](snapshot);}
  finally {workspace.inert=false;}
  for(const key of Object.keys(col)) delete col[key];
  Object.assign(col,next);state.tabs=snapshot.tabs;
  requestHistory.discardCollection(col.id);
  await markSaved();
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
  next.lastSync=new Date().toLocaleString()+" · "+n.added+" 추가 · "+n.updated+" 수정 · "+n.removed+" 삭제";
  await saveCollectionTransaction(col,next);
  selected.forEach(id=>drafts.discard(col.id,id));
  syncReviews.delete(col.id);render();status(col.lastSync);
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
    modal("baseUrl 등록", el("div", {},
      el("p", {text:target.name + (currentBaseUrl ? " 환경의 baseUrl이 기본값(" + currentBaseUrl + ")입니다. 명세의 서버 주소로 바꿀까요?" : " 환경에 baseUrl이 없습니다. 명세의 서버 주소를 등록할까요?")}),
      field("baseUrl", input(proposed, value => proposed = value, {id:"suggestedBaseUrl"})),
      el("p", {class:"hint",text:"취소하면 명세 변경만 유지하고 환경변수는 등록하지 않습니다."})
    ), () => {
      let parsed;
      try { parsed = new URL(proposed); } catch { throw Error("절대 URL을 입력하세요."); }
      if (!["http:", "https:"].includes(parsed.protocol)) throw Error("HTTP/HTTPS 주소를 입력하세요.");
      target.values.baseUrl = proposed;
      mark(col); render();
      status(target.name + " 환경에 baseUrl을 등록했습니다. 저장 버튼으로 보관하세요.");
    }, "등록");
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
    placeholder: "엔드포인트 이름·메서드·URL 검색",
    "aria-label": "엔드포인트 검색",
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
    status(ride.name + ": " + request.name + " 삽입");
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
          el("span", { class: "insert-hint", text: "삽입" }),
        ),
      ),
    );
    if (!visible.length)
      list.append(el("p", { class: "muted", text: "일치하는 HTTP 엔드포인트가 없습니다." }));
  }

  draw();
  modal(
    "엔드포인트 삽입",
    el(
      "div",
      { class: "ride-insert-palette" },
      search,
      el("p", {
        class: "hint",
        text: "클릭하거나 Enter로 현재 위치에 삽입합니다. 같은 엔드포인트도 여러 번 넣을 수 있습니다.",
      }),
      list,
    ),
    () => true,
    "닫기",
  );
}

function rideStepKey(col, ride, stepId) {
  return col.id + ":" + ride.id + ":" + stepId;
}

function rideSummaryKey(col, ride) {
  return col.id + ":" + ride.id;
}

function runnerView(col) {
  const root = el("div", { class: "view-inner", "data-view": "runner" });
  const list = rides(col);
  const ride = activeRide(col);
  const plan = ride.steps;
  const scenarioOptions=[["","현재 Mock 서버 설정 유지"],...(col.mock?.scenarios||[]).map(x=>[x.id,x.name])];
  const summary = rideSummaries.get(rideSummaryKey(col, ride));

  root.append(
    el(
      "div",
      { class: "page-heading" },
      el("h2", { text: "Ride" }),
      button(
        busy ? "중지" : "Ride 실행",
        () =>
          busy
            ? action(() => {
                rideManualStop = true;
                stopRun = true;
                return api.cancel();
              })
            : runCollection(col, ride),
        { class: "primary", id: "runSelected" },
      ),
    ),
    el("p", {
      class: "muted",
      text: "코스는 저장된 HTTP 요청의 실행 순서입니다. Ride는 선택한 코스를 실제로 실행합니다.",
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
        { id: "rideSelect", disabled: busy, "aria-label": "코스 선택" },
      ),
      button(
        "+ 새 코스",
        () =>
          askName("새 코스", "", (name) => {
            createRide(col, name);
            mark(col);
            render();
          }),
        { disabled: busy, id: "newRide" },
      ),
      button(
        "이름 변경",
        () =>
          askName("코스 이름 변경", ride.name, (name) => {
            renameRide(col, ride.id, name);
            mark(col);
            render();
          }),
        { disabled: busy },
      ),
      button(
        "삭제",
        () =>
          modal(
            "코스 삭제",
            el("p", { text: ride.name + " 코스를 삭제할까요?" }),
            () => {
              removeRide(col, ride.id);
              mark(col);
              render();
            },
            "삭제",
          ),
        { disabled: busy, class: "danger" },
      ),
    ),
  );

  root.append(
    el("label",{class:"mock-ride-toggle"},
      el("input",{type:"checkbox",checked:ride.useMockProxy===true,disabled:busy,
        onChange:event=>{ride.useMockProxy=event.target.checked;mark(col,{history:false});}}),
      " Mock Proxy를 통해 Ride 실행"
    ),
    el("p",{class:"hint",text:"활성 Mock Proxy로 요청을 전달합니다. 저장된 요청 URL은 변경하지 않습니다. 절대 URL은 Upstream과 일치해야 합니다."}),
    field("이 코스의 Mock 시나리오", select(ride.mockScenarioId||"",scenarioOptions,value=>{
      ride.mockScenarioId=value;
      mark(col,{history:false});
    },{disabled:busy,"aria-label":"코스 Mock 시나리오"})),
    el("p",{class:"hint",text:"시나리오를 선택한 코스는 자동으로 Mock Proxy를 경유합니다. 서버 실행이 필요하며 Ride 종료 후 이전 시나리오로 복원합니다."})
  );

  if (summary) {
    const label =
      summary.state === "passed"
        ? "✓ PASS"
        : summary.state === "failed"
          ? "× FAIL"
          : summary.state === "running"
            ? "● RUNNING"
            : "■ STOPPED";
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
        "+ 엔드포인트 삽입",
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
        " 실패 시 중단",
      ),
    ),
  );

  if (!plan.length)
    root.append(
      el("p", {
        class: "hint",
        text: "엔드포인트를 검색해 삽입하면 이 Ride의 테스트 시퀀스가 됩니다.",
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
        button("＋", () => endpointPicker(col, ride, index), {
          disabled: busy,
          title: "이 앞에 엔드포인트 삽입",
          "aria-label": index + 1 + "번 앞에 엔드포인트 삽입",
        }),
        el("span", { class: "ride-step-index", text: String(index + 1) }),
        requestBadge(request),
        button(request.name, () => open("request", request.id, col), {
          class: "text-button",
        }),
        button("↑", () => {
          moveRideStep(col, ride.id, step.id, -1);
          mark(col);
          render();
        }, { disabled: busy || index === 0, title: "위로" }),
        button("↓", () => {
          moveRideStep(col, ride.id, step.id, 1);
          mark(col);
          render();
        }, { disabled: busy || index === plan.length - 1, title: "아래로" }),
        button("삭제", () => {
          removeRideStep(col, ride.id, step.id);
          mark(col);
          render();
        }, { disabled: busy, "data-remove-step": step.id }),
        el("span", {
          class: "result " + (result && !runFailed(result) ? "metrics" : "error"),
          text: result
            ? (runFailed(result) ? "FAIL" : "PASS") +
              " · " +
              (result.status || "오류") +
              " · " +
              (result.elapsed || 0) +
              " ms"
            : "대기",
        }),
        result
          ? button(
              "결과",
              () =>
                modal(
                  request.name + " 실행 결과",
                  el(
                    "div",
                    {},
                    el("p", { text: result.error || ("HTTP " + result.status) }),
                    el("pre", { class: "response-body", text: result.body || "" }),
                  ),
                  () => true,
                  "닫기",
                ),
            )
          : null,
      ),
    );
  });

  if (plan.length)
    root.append(
      button("+ 엔드포인트 삽입", () => endpointPicker(col, ride, plan.length), {
        class: "text-button",
        disabled: busy,
      }),
    );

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
        throw Error("Ride를 실행하려면 같은 컬렉션의 Mock Proxy를 먼저 연결하세요.");
      const upstream=resolveRideUpstream(mockUpstreamSetting(state,col),runEnvironment.values||{});
      selected=selected.map(step=>({
        ...step,request:routeRideThroughMockProxy(step.request,{url:server.url,upstream})
      }));
      if(ride.mockScenarioId){
        if(!(col.mock?.scenarios||[]).some(s=>s.id===ride.mockScenarioId))
          throw Error("코스에 연결된 Mock 시나리오가 삭제되었습니다.");
        scenarioLease=await api["mock-scenario-acquire"](ride.mockScenarioId);
      }
    }catch(e){status(e.message);return;}
  }

  if (!selected.length) {
    if(scenarioLease)await api["mock-scenario-release"](scenarioLease.token).catch(()=>{});
    status("코스에 실행할 엔드포인트를 삽입하세요.");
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
        true,
        runEnvironment,
        runInterceptors,
      );
      rideStepResults.set(rideStepKey(col, ride, stepId), result);
      completed++;
      const failedStep = runFailed(result);
      if (failedStep) failed++;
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
      catch(error){status("Mock 시나리오 복원 실패: "+error.message);}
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
        button("새 저장소 만들기", () => createGitRepositoryDialog({
          collectionId: col.id, api, modal, status,
          onCreated(info) { gitInfo.set(col.id, info); render(); },
        }), { id: "gitCreateRepository", class: "primary" }),
        button("Open repository folder", () =>
          action(async () => {
            const r = await api["git-open"](col.id);
            if (r) {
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
        "Open an existing local Git repository or create a new folder and repository to share this collection.",
    }),
  );
  if (!info) return root;
  root.append(el("h3",{text:"최근 컬렉션 커밋"}),
    ...(info.commits?.length ? info.commits.map(commit => el("p", {text:commit.hash + " · " + commit.message})) : [el("p",{class:"muted",text:"아직 커밋이 없습니다."})]));

  root.append(
    el("p", { text: "Branch: " + info.branch }),
    el("pre", {
      class: "code-block",
      text: info.status || "Working tree clean",
    }),
    el(
      "div",
      { class: "actions" },
      button("Save collection to repository", () => {
        shareDialog(col, "저장소에 컬렉션 저장", async (options) => {
          gitInfo.set(col.id, await api["git-save"](col, options));
          render();
        });
      }),
      button("Refresh", () =>
        action(async () => {
          gitInfo.set(col.id, await api["git-status"](col.id));
          render();
        }),
      ),
      button("View Diff", () =>
        action(async () => {
          const text = await api["git-diff"](col.id);
          modal(
            "Collection Diff",
            el("pre", {
              class: "code-block",
              text:
                text || "No tracked diff. New files appear in the status list.",
            }),
            () => true,
            "Close",
          );
        }),
      ),
    ),
  );
  let message = "Update API collection";
  root.append(
    field(
      "Commit message",
      input(message, (v) => (message = v)),
    ),
    button(
      "Commit collection",
      () =>
        action(async () => {
          gitInfo.set(col.id, await api["git-commit"](col.id, message));
          status("Collection committed.");
          render();
        }),
      { class: "primary" },
    ),
    el("p", {
      class: "hint",
      text: "Only open-api.collection.json is committed. Other staged files are preserved. Use your Git client for push and pull.",
    }),
  );
  return root;
}
function requestFocusToken() {
  const root = document.activeElement?.closest?.("[data-view='request']");
  if (!root) return null;
  const controls = [...root.querySelectorAll("input, textarea, select")];
  const index = controls.indexOf(document.activeElement);
  if (index < 0) return null;
  const node = controls[index];
  return {
    index,
    start: typeof node.selectionStart === "number" ? node.selectionStart : null,
    end: typeof node.selectionEnd === "number" ? node.selectionEnd : null,
  };
}
function restoreRequestFocus(token) {
  if (!token) return;
  const root = document.querySelector("[data-view='request']");
  const node = root?.querySelectorAll("input, textarea, select")[token.index];
  if (!node) return;
  node.focus();
  if (
    token.start !== null &&
    token.end !== null &&
    typeof node.setSelectionRange === "function"
  ) {
    try {
      node.setSelectionRange(token.start, token.end);
    } catch {}
  }
}
function applyRequestHistory(direction) {
  const tab = active();
  if (!tab || tab.kind !== "request") return false;
  const col = state.collections.find((item) => item.id === tab.cid);
  const saved = col?.requests.find((item) => item.id === tab.id);
  if (!col || !saved) return false;
  const draft = drafts.get(col.id, saved);
  const token = requestFocusToken();
  const next =
    direction === "redo"
      ? requestHistory.redo(col.id, saved.id, draft)
      : requestHistory.undo(col.id, saved.id, draft);
  if (!next) {
    status(direction === "redo" ? "다시 적용할 변경이 없습니다." : "되돌릴 변경이 없습니다.");
    return true;
  }
  for (const name of Object.keys(draft)) delete draft[name];
  Object.assign(draft, next);
  mark(col, { history: false });
  refreshDirty(col);
  render();
  restoreRequestFocus(token);
  status(direction === "redo" ? "변경을 다시 적용했습니다." : "변경을 되돌렸습니다.");
  return true;
}
async function persist(only = null) {
  const snapshot = drafts.snapshot(state, only);
  snapshot.collapsed = [...collapsed];
  const workspace=document.querySelector(".workspace");workspace.inert=true;
  try {await api["workspace-save"](snapshot);} finally {workspace.inert=false;}
  // Commit only after durable storage succeeds; preserve object references used by views.
  for (const col of state.collections) {
    const saved = snapshot.collections.find(c => c.id === col.id);
    for (const request of col.requests) {
      if (only && (only.cid !== col.id || (only.id && only.id !== request.id))) continue;
      const next = saved.requests.find(r => r.id === request.id);
      for (const name of Object.keys(request)) delete request[name];
      Object.assign(request, next);
    }
  }
  await markSaved();
  renderTabs();
}
// Everything except open request drafts has just reached the disk.
async function markSaved() {
  rememberSaved();
  dirty.clear();
  for (const col of state.collections)
    if (col.requests.some(r => drafts.changed(col.id, r))) dirty.add(col.id);
  await api["set-dirty"](dirty.size > 0);
}
async function saveRequest(tab = active()) {
  if (!tab || tab.kind !== "request") {
    status("저장할 요청 탭을 선택하세요.");
    return;
  }
  const col = state.collections.find((item) => item.id === tab.cid);
  const target = col?.requests.find((item) => item.id === tab.id);
  if (!col || !target) {
    status("저장할 요청을 찾을 수 없습니다.");
    return;
  }
  await action(async () => {
    await persist(tab);
    drafts.discard(col.id, target.id);
    render();
    status(target.name + " 요청을 저장했습니다.");
  });
}
async function save() {
  await action(async () => {
    await persist();
    render();
    status("워크스페이스를 저장했습니다.");
  });
}
// Shared files are written from saved requests, so open edits are saved first
// instead of being left out without a word.
function shareDialog(col, title, share, label = "Save") {
  const unsaved = col.requests.filter((r) => drafts.changed(col.id, r)).length;
  const current = drafts.snapshot(state, { cid: col.id }).collections.find((x) => x.id === col.id);
  const notice = shareNotice(current);
  modal(
    title,
    el("div", {},
      unsaved
        ? el("p", { text: `저장하지 않은 요청 변경 ${unsaved}개를 먼저 저장한 뒤 공유합니다.` })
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
    "Export Collection",
    async (options) => {
      if (await api["save-collection"](col, options)) status("컬렉션을 내보냈습니다.");
    },
    "Export",
  );
}
function addCollection(col, kind = "overview") {
  state.collections.push(col);
  mark(col);
  open(kind, null, col);
}
function startBlankCollection() {
  askName("Create Collection", "", (name) => addCollection(collection(name)));
}
function startOpenApiCollection() {
  let source = "";
  const auth = specAuthEditor();
  modal(
    "OpenAPI로 시작하기",
    el(
      "div",
      {},
      el("p", { class: "muted", text: "OpenAPI 3.x 파일 또는 URL에서 새 컬렉션을 시작합니다." }),
      field(
        "Specification URL",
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
        button("OpenAPI 파일 선택", () =>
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
      if (!source) throw Error("OpenAPI URL을 입력하거나 파일을 선택하세요.");
      status("OpenAPI 명세를 불러오는 중…");
      const result = await api["sync-spec"](source, [], auth.value());
      const col = collection(result.title || "OpenAPI Collection");
      col.source = source;
      specAuths.set(col.id, source, auth.value());
      addCollection(col, "spec");
      beginSyncReview(col, result);
    },
    "URL로 시작",
  );
}
function newCollectionFlow() {
  modal(
    "새 컬렉션",
    el(
      "div",
      { class: "actions" },
      button("빈 컬렉션으로 시작", startBlankCollection),
      button("OpenAPI로 시작하기", startOpenApiCollection, { class: "primary" }),
    ),
    () => true,
    "닫기",
  );
}
$("newCollection").onclick = newCollectionFlow;
$("importCollectionFile").onclick = () =>
  action(async () => {
    $("collectionActions").hidePopover();
    const value = await api["open-collection"]();
    if (value) {
      const col = normalize(value);
      if (state.collections.some((c) => c.id === col.id))
        col.id = crypto.randomUUID();
      state.collections.push(col);
      mark(col);
      open("overview", null, col);
    }
  });
$("openCollection").addEventListener("click", () => {
  const rect = $("openCollection").getBoundingClientRect();
  $("collectionActions").style.top = rect.bottom + 6 + "px";
  $("collectionActions").style.left = "10px";
});
$("collectionActions").addEventListener("toggle", event => {
  $("openCollection").setAttribute("aria-expanded", String(event.newState === "open"));
});
$("exportActiveCollection").onclick = () => {
  $("collectionActions").hidePopover();
  exportCollection(c());
};
$("scriptsButton").onclick = () => open("scripts");
$("newRequest").onclick = () => newRequest();
$("collectionHome").onclick = () => open("overview");
$("collectionSwitch").addEventListener("click", () => {
  const picker = $("collectionPicker");
  picker.replaceChildren(...state.collections.map(col =>
    button(col.title + (col.id === c().id ? " ✓" : ""), () => {
      picker.hidePopover();
      open("overview", null, col);
    }, {"aria-current": col.id === c().id ? "true" : "false"})
  ));
  const rect = $("collectionSwitch").getBoundingClientRect();
  picker.style.top = rect.bottom + 6 + "px";
  picker.style.left = Math.max(8, rect.right - 240) + "px";
});
$("collectionPicker").addEventListener("toggle", event => {
  $("collectionSwitch").setAttribute("aria-expanded", String(event.newState === "open"));
});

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
$("searchButton").onclick = () => $("search").focus();
$("environmentSelect").onchange = (e) => {
  const collection=c();
  selectEnvironment(collection, e.target.value);
  render();
  void syncRunningMockEnvironment(collection);
};
$("shortcuts").onclick = () =>
  modal(
    "Keyboard Shortcuts",
    el(
      "div",
      { class: "shortcut-list" },
      ...[
        "Send request",
        "⌘ / Ctrl + Enter",
        "Save current request",
        "⌘ / Ctrl + S",
        "Save workspace",
        "⇧ + ⌘ / Ctrl + S",
        "Undo request edit",
        "⌘ / Ctrl + Z",
        "Redo request edit",
        "⇧ + ⌘ / Ctrl + Z",
        "New request / tab",
        "⌘ / Ctrl + N / T",
        "Close tab",
        "⌘ / Ctrl + W",
        "Reopen closed tab",
        "⇧ + ⌘ / Ctrl + T",
        "Next / previous tab",
        "Ctrl + Tab / Ctrl + ⇧ + Tab",
        "Next / previous tab (Mac)",
        "⌘ + ⌥ + → / ←",
        "Jump to tab (9 = last)",
        "⌘ / Ctrl + 1–9",
        "Search requests",
        "⌘ / Ctrl + K",
      ].map((text) => el("span", { text })),
    ),
    () => true,
    "Close",
  );
function handleAppShortcut(shortcut) {
  if ($("dialog").open) return;
  if (shortcut === "save-request") void saveRequest();
  else if (shortcut === "save-workspace") void save();
  else if (shortcut === "new-request" || shortcut === "new-tab") newRequest();
  else if (shortcut === "close-tab" && active()) closeTab(active());
  else if (shortcut === "restore-tab") reopenClosedTab();
  else if (shortcut === "tab-next") cycleTab(1);
  else if (shortcut === "tab-previous") cycleTab(-1);
  else if (shortcut.startsWith("select-tab-"))
    selectTab(numberedTabIndex(state.tabs.length, Number(shortcut.slice(-1))));
  else if (shortcut === "search") $("search").focus();
  else if (shortcut === "send-request" && active()?.kind === "request")
    sendRequest(
      c(),
      c().requests.find((r) => r.id === active().id),
    );
}
api.onShortcut(handleAppShortcut);
api.onSaveBeforeClose?.(() =>
  action(async () => {
    await persist();
    await api["close-after-save"]();
  }),
);
document.addEventListener("keydown", (e) => {
  if ($("dialog").open) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z" && active()?.kind === "request") {
    if (!undoesRequestEdit(document.activeElement)) return;
    e.preventDefault();
    applyRequestHistory(e.shiftKey ? "redo" : "undo");
    return;
  }
  // Fallback for keyboard events not intercepted by Electron (also useful in smoke tests).
  const shortcut = resolveShortcut({
    type: "keyDown", key: e.key, meta: e.metaKey, control: e.ctrlKey,
    shift: e.shiftKey, alt: e.altKey,
  });
  if (!shortcut) return;
  e.preventDefault();
  handleAppShortcut(shortcut);
});
const resize = $("sidebarResizer");
resize.onpointerdown = (e) => {
  resize.setPointerCapture(e.pointerId);
  resize.onpointermove = (e) =>
    document.documentElement.style.setProperty(
      "--sidebar",
      Math.max(200, Math.min(520, e.clientX)) + "px",
    );
  resize.onpointerup = () => (resize.onpointermove = null);
};
resize.onkeydown = (e) => {
  if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    const width = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--sidebar"),
    );
    document.documentElement.style.setProperty(
      "--sidebar",
      Math.max(200, Math.min(520, width + (e.key === "ArrowLeft" ? -20 : 20))) +
        "px",
    );
  }
};
// Network panel is a separate module: pass only the entry ID over this event.
// Actual response capture and secret scrubbing happen in the Electron main process.
async function captureNetworkResponse(entryId) {
  if(!state.collections?.length)throw Error("Mock 규칙을 저장할 컬렉션이 없습니다.");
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
    el("span",{text:"동일 경로의 기존 Mock 규칙을 덮어쓰겠습니다."})
  );
  const source=el("p",{class:"muted",text:
    candidate.method+" "+candidate.path+" — HTTP "+candidate.status+
    " ("+candidate.contentType+")"});
  const responseEditor=textarea(editedBody,v=>{editedBody=v;error.textContent="";},
    {rows:12,class:"mock-capture-editor",spellcheck:false});
  function selected(){
    const col=state.collections.find(item=>item.id===chosenId);
    if(!col)throw Error("대상 컬렉션을 선택하세요.");
    return col;
  }
  function proposed(){
    return prepareCapturedRule(selected(),candidate,editedBody);
  }
  function refresh(){
    const {rule,overwriting}=proposed();
    summary.textContent="등록 경로: "+rule.method+" "+rule.path+
      (overwriting?" · 기존 규칙 존재":" · 신규 규칙");
    overwrite.hidden=!overwriting;
    overwriteApproved=false;
    overwrite.querySelector("input").checked=false;
    error.textContent="";
  }
  const picker=select(chosenId,state.collections.map(item=>[item.id,item.title]),value=>{
    chosenId=value;
    refresh();
  },{"aria-label":"목킹할 컬렉션"});
  const preview=button("DTO 검증",async()=>{
    try{
      const {request,rule}=proposed();
      const result=await api["mock-preview"](request,rule);
      error.textContent="검증 통과: HTTP "+result.status;
    }catch(e){error.textContent="검증 실패: "+e.message;}
  });
  const content=el("div",{class:"mock-capture-dialog"},
    el("p",{text:"Network 응답을 선택한 컬렉션의 Mock 규칙으로 등록합니다. 실제 API 요청이나 기존 응답은 변경하지 않습니다."}),
    field("대상 컬렉션",picker),
    source,
    summary,
    field("응답 JSON (저장 전 편집 가능)",responseEditor),
    el("p",{class:"hint",text:candidate.warning}),
    overwrite,
    preview,
    error
  );
  refresh();
  modal("Mock this response",content,async()=>{
    try {
      const col=selected();
      const {request,rule,overwriting}=proposed();
      if(overwriting&&!overwriteApproved) {
        error.textContent="기존 규칙을 덮어쓰려면 확인란을 선택하세요.";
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
        }catch(e){note=" · 실행 중 서버 반영 실패: "+e.message;}
      }
      open("mock",null,col);
      status("Mock 규칙을 추가했습니다. 워크스페이스 저장을 눌러 보관하세요."+note);
      return true;
    }catch(e) {
      error.textContent="추가 실패: "+e.message;
      return false;
    }
  },"Mock 규칙 추가");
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
  },{"aria-label":"Track 프록시 컬렉션"});
  const content=el("div",{class:"track-proxy-dialog"},
    el("p",{text:runtime.enabled?"연결 중: "+runtime.url+" · "+(state.collections.find(col=>col.id===runtime.collectionId)?.title||"알 수 없는 컬렉션"):"현재 Mock Proxy가 중지되어 있습니다."}),
    field("컬렉션",picker),
    field("Local Port",input(port,value=>{
      port=Number(value);
      address.textContent="http://127.0.0.1:"+value;
    },{type:"number",min:1024,max:65535})),
    field("Upstream URL (기본 {{baseUrl}})",upstreamInput),
    field("Track 연결 주소",address),
    el("div",{class:"actions"},
      button("주소 복사",()=>action(async()=>{
        await api.copy("http://127.0.0.1:"+port);
        feedback.textContent="프록시 주소를 복사했습니다.";
      })),
      runtime.enabled?button("연결 해제",()=>action(async()=>{
        await api["mock-stop"]();
        feedback.textContent="Mock Proxy 연결을 해제했습니다.";
        window.dispatchEvent(new Event("free-rider:track-proxy-updated"));
      }),{class:"danger"}):null
    ),
    el("p",{class:"hint",text:"연결 후 추적할 앱의 API Base URL을 위 로컬 주소로 설정하세요. Mock 규칙은 응답을 대체하고 나머지는 Upstream으로 전달됩니다. 기록의 인증정보는 제거되므로 Track에서 코스에 추가할 때는 저장된 원본 요청을 사용합니다."}),
    feedback
  );
  modal("Track · Mock Proxy 연결",content,async()=>{
    try{
      const col=state.collections.find(item=>item.id===collectionId);
      if(!col)throw Error("컬렉션을 선택하세요.");
      const next=await api["mock-start"]({...mockServerConfig(state,col),port,upstream});
      state.mockServer.port=port;
      state.mockServer.upstreams[col.id]=upstream;
      mark(col,{history:false});
      window.dispatchEvent(new Event("free-rider:track-proxy-updated"));
      status("Track Mock Proxy 연결: "+next.url);
      return true;
    }catch(e){feedback.textContent=e.message;return false;}
  },"연결 / 설정 적용");
}

async function addTrackEntryToCourse(entryId){
  const history=await api["network-history"]();
  const entry=history.find(item=>item.id===entryId);
  if(!entry)throw Error("Track 기록을 찾을 수 없습니다.");
  const col=state.collections.find(item=>item.id===entry.collectionId)||c();
  if(!col)throw Error("컬렉션을 찾을 수 없습니다.");
  const target=new URL(entry.request?.url||"");
  const matched=matchRequest(col,{
    method:entry.request?.method,
    path:target.pathname,
    requestId:entry.requestId
  });
  if(!matched)throw Error("일치하는 저장된 HTTP 요청이 없습니다. 먼저 컬렉션에 엔드포인트를 추가하세요.");
  const courses=rides(col);
  let chosen=activeRide(col).id;
  modal("Track → 코스에 추가",el("div",{},
    el("p",{text:matched.method+" "+target.pathname+" 요청을 코스에 삽입합니다."}),
    field("대상 코스",select(chosen,courses.map(course=>[course.id,course.name]),v=>{chosen=v;})),
    el("p",{class:"hint",text:"Track의 마스킹된 요청을 복제하지 않고 컬렉션의 저장된 요청을 참조합니다."})
  ),()=>{
    insertRideStep(col,chosen,matched.id);
    mark(col,{history:false});
    render();
    status("Track 요청을 코스에 추가했습니다.");
    return true;
  },"코스에 추가");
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
    "저장된 작업 공간을 열지 못했습니다",
    el("div", {},
      el("p", { text: "지금 보이는 것은 빈 기본 화면이고, 저장된 컬렉션은 파일에 그대로 있습니다. 키체인 접근을 거부했다면 허용한 뒤 다시 시도하세요." }),
      el("p", { class: "hint", text: "이 상태에서 새로 저장하면 원본 파일을 workspace.enc.unreadable-… 이름으로 먼저 복사해 둡니다." }),
      el("p", { class: "hint", text: error.message.replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, "") }),
    ),
    async () => {
      $("dialog").close();
      await loadWorkspace();
      return false; // loadWorkspace may have opened this dialog again.
    },
    "다시 시도",
  );
}
async function loadWorkspace() {
  let loadError = null;
  const saved = await api["workspace-load"]().catch((e) => {
    loadError = e;
    return null;
  });
  if (saved && Array.isArray(saved.collections)) {
    state = saved;
    const legacyInterceptors = state.globalScripts;
    state.collections.forEach((col) => {
      if (!col.interceptors && legacyInterceptors)
        col.interceptors = structuredClone(legacyInterceptors);
      normalize(col);
    });
    delete state.globalScripts;
    state.selectedEnvironments ||= {};
    state.tabs ||= [];
    state.layout ||= "vertical";
    collapsed = new Set(state.collapsed || []);
  }
  if (state.collections.length) {
    state.activeCollection ||= state.collections[0].id;
    if (!state.activeTab) open("overview");
    else render();
  } else {
    state.activeCollection = null;
    state.activeTab = null;
    render();
  }
  rememberSaved();
  if (loadError) showLoadError(loadError);
}
window.appReady = loadWorkspace();
