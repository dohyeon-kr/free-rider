import { modal } from "./dialog.js";
import { icon } from "./dom.js";
import { openMenu } from "./menu.js";
import { parseJsonExact } from "../modules/runner/json-text.mjs";
import { locale, tr } from "../i18n.mjs";

const api = window.client;
const network = {
  entries: [],
  selected: null,
  open: false,
  tab: "response",
  filter: "",
  method: "ALL",
  status: "ALL",
  responseQuery: "",
  collapsedJson: new Set(),
  jar: null,
  message: "",
  proxy: null,
};

let networkMessageTimer = null;
function beginMockCapture(entry) {
  window.dispatchEvent(new CustomEvent("free-rider:mock-from-network", {detail:{entryId:entry.id}}));
}
function addEntryToCourse(entry) {
  window.dispatchEvent(new CustomEvent("free-rider:track-add-to-ride", {detail:{entryId:entry.id}}));
}
function connectProxy() {
  window.dispatchEvent(new Event("free-rider:track-connect-proxy"));
}
async function refreshProxy() {
  try { network.proxy = await api["mock-state"](); }
  catch (error) { network.message = error.message; }
  renderPanel();
}

const COOKIE_COLUMN_WIDTHS_STORAGE_KEY = "free-rider.network.cookie-column-widths";
const COOKIE_COLUMNS = [
  { key: "name", label: "Name", width: 140, min: 80 },
  { key: "value", label: "Value", width: 340, min: 140 },
  { key: "domain", label: "Domain", width: 220, min: 120 },
  { key: "path", label: "Path", width: 120, min: 80 },
  { key: "flags", label: "Flags", width: 180, min: 110 },
];

function loadCookieColumnWidths() {
  const defaults = Object.fromEntries(COOKIE_COLUMNS.map((column) => [column.key, column.width]));
  try {
    const saved = JSON.parse(localStorage.getItem(COOKIE_COLUMN_WIDTHS_STORAGE_KEY) || "{}");
    for (const column of COOKIE_COLUMNS) {
      const width = Number(saved[column.key]);
      if (Number.isFinite(width)) defaults[column.key] = Math.max(column.min, Math.round(width));
    }
  } catch {
    // Keep defaults when storage is unavailable or contains invalid data.
  }
  return defaults;
}

function saveCookieColumnWidths(widths) {
  try {
    localStorage.setItem(COOKIE_COLUMN_WIDTHS_STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // Column resizing should still work when storage is unavailable.
  }
}

const cookieColumnWidths = loadCookieColumnWidths();

function cookieTableWidth() {
  return COOKIE_COLUMNS.reduce((total, column) => total + cookieColumnWidths[column.key], 0);
}

function cookieColumnHeader(column, col, table) {
  const handle = h("span", {
    class: "network-cookie-resizer",
    role: "separator",
    tabindex: "0",
    "aria-orientation": "vertical",
    "aria-label": tr`${column.label} 열 너비 조절`,
    title: tr("드래그하여 열 너비 조절 · 더블클릭하여 초기화"),
  });
  const header = h(
    "th",
    {},
    h("span", { class: "network-cookie-heading", text: column.label }),
    handle,
  );

  const applyWidth = (width, persist = true) => {
    cookieColumnWidths[column.key] = Math.max(column.min, Math.round(width));
    col.style.width = `${cookieColumnWidths[column.key]}px`;
    table.style.width = `${cookieTableWidth()}px`;
    if (persist) saveCookieColumnWidths(cookieColumnWidths);
  };

  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = cookieColumnWidths[column.key];
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add("network-cookie-resizing");

    const move = (moveEvent) => {
      applyWidth(startWidth + moveEvent.clientX - startX, false);
    };
    const finish = () => {
      saveCookieColumnWidths(cookieColumnWidths);
      document.body.classList.remove("network-cookie-resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
    };

    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  });

  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    applyWidth(cookieColumnWidths[column.key] + (event.key === "ArrowRight" ? 16 : -16));
  });

  handle.addEventListener("dblclick", () => applyWidth(column.width));
  return header;
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "onClick") node.addEventListener("click", value);
    else if (key === "onContextMenu") node.addEventListener("contextmenu", value);
    else if (key === "onInput") node.addEventListener("input", value);
    else if (key === "onChange") node.addEventListener("change", value);
    else if (key === "disabled") node.disabled = !!value;
    else if (key === "checked") node.checked = !!value;
    else if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function button(text, onClick, attrs = {}) {
  return h("button", { ...attrs, text, onClick });
}

function safeUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function requestName(entry) {
  const url = safeUrl(entry.request?.url);
  if (!url) return entry.name || entry.request?.url || "Request";
  return (url.pathname || "/") + url.search;
}

function statusGroup(status) {
  if (!status) return "ERR";
  return `${Math.floor(status / 100)}xx`;
}

function statusClass(status) {
  if (!status) return "network-status-error";
  if (status >= 500) return "network-status-5xx";
  if (status >= 400) return "network-status-4xx";
  if (status >= 300) return "network-status-3xx";
  if (status >= 200) return "network-status-2xx";
  return "";
}

function filteredEntries() {
  const q = network.filter.trim().toLowerCase();
  return network.entries.filter((entry) => {
    const method = String(entry.request?.method || "GET").toUpperCase();
    const status = entry.response?.status || 0;
    if (network.method !== "ALL" && method !== network.method) return false;
    if (network.status !== "ALL" && statusGroup(status) !== network.status) return false;
    if (!q) return true;
    return [
      entry.name,
      entry.collectionTitle,
      entry.request?.url,
      entry.request?.method,
      String(status),
      entry.response?.statusText,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

function selectedEntry() {
  return network.entries.find((entry) => entry.id === network.selected) || null;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function updateNetworkButton() {
  const control = document.getElementById("networkButton");
  if (!control) return;
  control.replaceChildren(...[
    icon("activity"),
    h("span", { text: "Track" }),
    network.entries.length ? h("span", { class: "count", text: network.entries.length }) : null,
  ].filter(Boolean));
  control.setAttribute("aria-expanded", String(network.open));
}

function quoteShell(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

function curlFor(entry) {
  const request = entry.request || {};
  const lines = ["curl", "-X", String(request.method || "GET").toUpperCase(), quoteShell(request.url || "")];
  for (const [key, value] of Object.entries(request.headers || {}))
    lines.push("-H", quoteShell(`${key}: ${value}`));
  const body = request.body;
  if (body && typeof body === "object" && body.__freeRiderMultipart === 1) {
    for (const part of body.parts || []) {
      if (part.kind === "file") lines.push("-F", quoteShell(`${part.key}=@${part.name || "file"}`));
      else lines.push("-F", quoteShell(`${part.key}=${part.value ?? ""}`));
    }
  } else if (body !== undefined && body !== null && String(body) !== "") {
    lines.push("--data-raw", quoteShell(String(body)));
  }
  return lines.join(" \\\n  ");
}

function copy(text, message = tr("복사했습니다.")) {
  api.copy(text).then(() => {
    if (networkMessageTimer) clearTimeout(networkMessageTimer);
    network.message = message;
    renderPanel();
    networkMessageTimer = setTimeout(() => {
      if (network.message !== message) return;
      network.message = "";
      networkMessageTimer = null;
      renderPanel();
    }, 2000);
  }).catch((error) => {
    if (networkMessageTimer) {
      clearTimeout(networkMessageTimer);
      networkMessageTimer = null;
    }
    network.message = error.message;
    renderPanel();
  });
}

function headerTable(headers) {
  const rows = Object.entries(headers || {}).sort(([a], [b]) => a.localeCompare(b));
  if (!rows.length) return h("p", { class: "network-empty", text: tr("헤더가 없습니다.") });
  return h(
    "table",
    { class: "network-kv" },
    h("tbody", {}, rows.map(([key, value]) =>
      h("tr", {}, h("th", { text: key }), h("td", { text: String(value) })),
    )),
  );
}

function cookieTable(cookies) {
  if (!cookies?.length) return h("p", { class: "network-empty", text: tr("쿠키가 없습니다.") });

  const table = h("table", { class: "network-cookie-table" });
  const columns = COOKIE_COLUMNS.map((column) => {
    const col = h("col");
    col.style.width = `${cookieColumnWidths[column.key]}px`;
    return col;
  });
  table.style.width = `${cookieTableWidth()}px`;
  table.append(
    h("colgroup", {}, columns),
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        COOKIE_COLUMNS.map((column, index) => cookieColumnHeader(column, columns[index], table)),
      ),
    ),
    h("tbody", {}, cookies.map((cookie) => {
      const flags = [
        cookie.httpOnly ? "HttpOnly" : "",
        cookie.secure ? "Secure" : "",
        cookie.sameSite && cookie.sameSite !== "unspecified" ? `SameSite=${cookie.sameSite}` : "",
        cookie.session ? "Session" : "",
      ].filter(Boolean).join(" · ");
      return h("tr", {},
        h("td", { text: cookie.name || "" }),
        h("td", { class: "network-cookie-value", text: cookie.value || "" }),
        h("td", { text: cookie.domain || "" }),
        h("td", { text: cookie.path || "/" }),
        h("td", { text: flags }),
      );
    })),
  );

  return h("div", { class: "network-cookie-scroll" }, table);
}

function jsonPath(parent, key, array) {
  if (array) return `${parent}[${key}]`;
  return /^[A-Za-z_$][\w$]*$/.test(String(key))
    ? `${parent}.${key}`
    : `${parent}[${JSON.stringify(String(key))}]`;
}

function jsonMatches(value, path, key, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  if (`${path} ${key ?? ""}`.toLowerCase().includes(q)) return true;
  if (value && typeof value === "object") {
    return Object.entries(value).some(([childKey, child]) =>
      jsonMatches(child, jsonPath(path, childKey, Array.isArray(value)), childKey, q),
    );
  }
  return String(value).toLowerCase().includes(q);
}

function jsonValue(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (value === null) return "null";
  return String(value);
}

function jsonTree(value, path = "$", key = null, query = "") {
  if (!jsonMatches(value, path, key, query)) return null;
  const object = value !== null && typeof value === "object";
  const row = h("div", { class: "network-json-row" });
  if (object) {
    const collapsed = network.collapsedJson.has(path) && !query;
    row.append(
      button("", () => {
        collapsed ? network.collapsedJson.delete(path) : network.collapsedJson.add(path);
        renderPanel();
      }, { class: "network-json-toggle icon-button", "data-lucide": "chevron-right", "aria-expanded": !collapsed, title: collapsed ? tr("펼치기") : tr("접기") }),
      h("span", { class: "network-json-key", text: key === null ? "$" : String(key) }),
      h("span", { class: "network-json-meta", text: Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value).length}}` }),
      button("", () => copy(path, tr`${path} JSONPath를 복사했습니다.`), { class: "network-json-copy icon-button", "data-lucide": "copy", title: `Copy JSONPath · ${path}` }),
    );
    const children = h("div", { class: "network-json-children" });
    if (!collapsed || query) {
      for (const [childKey, child] of Object.entries(value)) {
        const childPath = jsonPath(path, childKey, Array.isArray(value));
        const childNode = jsonTree(child, childPath, childKey, query);
        if (childNode) children.append(childNode);
      }
    }
    return h("div", { class: "network-json-node" }, row, children);
  }
  row.append(
    h("span", { class: "network-json-spacer" }),
    h("span", { class: "network-json-key", text: key === null ? "$" : String(key) }),
    h("span", { class: `network-json-value ${typeof value}`, text: jsonValue(value) }),
    button("", () => copy(path, tr`${path} JSONPath를 복사했습니다.`), { class: "network-json-copy icon-button", "data-lucide": "copy", title: `Copy JSONPath · ${path}` }),
  );
  return row;
}

function highlightedText(text, query) {
  const pre = h("pre", { class: "network-code" });
  if (!query) {
    pre.textContent = text;
    return pre;
  }
  const source = String(text);
  const lower = source.toLowerCase();
  const needle = query.toLowerCase();
  let from = 0;
  let index;
  while ((index = lower.indexOf(needle, from)) !== -1) {
    pre.append(document.createTextNode(source.slice(from, index)));
    pre.append(h("mark", { text: source.slice(index, index + needle.length) }));
    from = index + needle.length;
  }
  pre.append(document.createTextNode(source.slice(from)));
  return pre;
}

function bodyInspector(body, query = "") {
  if (body && typeof body === "object") return h("div", { class: "network-json-tree" }, jsonTree(body, "$", null, query));
  const text = String(body || "");
  try {
    const parsed = parseJsonExact(text);
    return h("div", { class: "network-json-tree" }, jsonTree(parsed, "$", null, query));
  } catch {
    return highlightedText(text, query);
  }
}

function detailHeaders(entry) {
  return h("div", { class: "network-detail-section" },
    h("h3", { text: "General" }),
    headerTable({
      "Request URL": entry.request?.url || "",
      "Request Method": entry.request?.method || "",
      "Status Code": `${entry.response?.status || "Error"} ${entry.response?.statusText || ""}`.trim(),
    }),
    h("h3", { text: "Request Headers" }),
    headerTable(entry.request?.headers),
    h("h3", { text: "Response Headers" }),
    headerTable(entry.response?.headers),
  );
}

function detailRequest(entry) {
  return h("div", { class: "network-detail-section" },
    h("div", { class: "network-inline-actions" },
      button(tr("URL 복사"), () => copy(entry.request?.url || "", tr("URL을 복사했습니다."))),
      button(tr("cURL 복사"), () => copy(curlFor(entry), tr("cURL을 복사했습니다."))),
    ),
    h("h3", { text: "Request Body" }),
    entry.request?.body ? bodyInspector(entry.request.body) : h("p", { class: "network-empty", text: tr("요청 본문이 없습니다.") }),
  );
}

function detailResponse(entry) {
  const input = h("input", {
    class: "network-response-search",
    type: "search",
    placeholder: tr("응답 검색"),
    value: network.responseQuery,
    onInput: (event) => {
      // Replace only the result. Rebuilding the input itself breaks Korean typing.
      network.responseQuery = event.target.value;
      const next = bodyInspector(body, network.responseQuery.trim());
      result.replaceWith(next);
      result = next;
    },
  });
  const body = entry.response?.body || "";
  let result = bodyInspector(body, network.responseQuery.trim());
  let parsed = null;
  try { parsed = typeof body === "string" ? parseJsonExact(body) : body; } catch {}
  return h("div", { class: "network-detail-section" },
    h("div", { class: "network-response-tools" },
      input,
      parsed && typeof parsed === "object" ? button(tr("모두 접기"), () => {
        const collect = (value, path = "$" ) => {
          if (!value || typeof value !== "object") return;
          network.collapsedJson.add(path);
          for (const [key, child] of Object.entries(value)) collect(child, jsonPath(path, key, Array.isArray(value)));
        };
        collect(parsed);
        renderPanel();
      }) : null,
      parsed && typeof parsed === "object" ? button(tr("모두 펼치기"), () => {
        network.collapsedJson.clear();
        renderPanel();
      }) : null,
      button(tr("복사"), () => copy(body, tr("응답 본문을 복사했어요."))),
    ),
    entry.response?.bodyTruncated ? h("p", { class: "network-warning", text: tr("히스토리에는 응답 본문 앞 512KB만 보관됩니다.") }) : null,
    result,
  );
}

function detailCookies(entry) {
  return h("div", { class: "network-detail-section" },
    h("h3", { text: "Request Cookies" }),
    cookieTable(entry.cookies?.request || []),
    h("h3", { text: "Set-Cookie" }),
    entry.cookies?.setCookie?.length
      ? h("pre", { class: "network-code", text: entry.cookies.setCookie.join("\n") })
      : h("p", { class: "network-empty", text: tr("이 응답의 Set-Cookie 헤더가 없습니다.") }),
    h("h3", { text: "Cookie Jar after response" }),
    cookieTable(entry.cookies?.current || []),
  );
}

function detailTiming(entry) {
  const timing = entry.timing || {};
  const total = Math.max(1, Number(timing.total || entry.response?.elapsed || 0));
  const waiting = Math.max(0, Number(timing.waiting || 0));
  const download = Math.max(0, Number(timing.download || 0));
  const waitBar = h("span", { class: "network-waterfall-wait" });
  waitBar.style.width = `${Math.min(100, waiting / total * 100)}%`;
  const downloadBar = h("span", { class: "network-waterfall-download" });
  downloadBar.style.width = `${Math.min(100, download / total * 100)}%`;
  return h("div", { class: "network-detail-section" },
    h("h3", { text: "Timing" }),
    h("div", { class: "network-timing-row" }, h("span", { text: "Waiting (TTFB)" }), h("strong", { text: `${waiting} ms` })),
    h("div", { class: "network-timing-row" }, h("span", { text: "Content Download" }), h("strong", { text: `${download} ms` })),
    h("div", { class: "network-timing-row" }, h("span", { text: "Network Total" }), h("strong", { text: `${timing.total ?? entry.response?.elapsed ?? 0} ms` })),
    h("div", { class: "network-timing-row" }, h("span", { text: "Request Total + scripts" }), h("strong", { text: `${entry.response?.elapsed || 0} ms` })),
    h("div", { class: "network-waterfall" }, waitBar, downloadBar),
    h("div", { class: "network-waterfall-legend" }, h("span", { text: "Waiting" }), h("span", { text: "Download" })),
  );
}

function renderDetail(entry) {
  if (!entry) return h("div", { class: "network-detail-empty", text: tr("요청을 선택하면 Headers, Response, Cookies, Timing을 볼 수 있습니다.") });
  const tabs = [
    ["headers", "Headers"],
    ["request", "Request"],
    ["response", "Response"],
    ["cookies", "Cookies"],
    ["timing", "Timing"],
  ];
  const content = {
    headers: () => detailHeaders(entry),
    request: () => detailRequest(entry),
    response: () => detailResponse(entry),
    cookies: () => detailCookies(entry),
    timing: () => detailTiming(entry),
  }[network.tab]();
  return h("div", { class: "network-detail" },
    h("div", { class: "network-detail-head" },
      h("div", {},
        h("strong", { text: (entry.source === "mock-proxy" ? "[" + (entry.mode === "mock" ? "Mock" : "Proxy") + "] " : "") + (entry.name || requestName(entry)) }),
        h("span", { class: "network-detail-url", text: entry.request?.url || "" }),
      ),
      h("div", { class: "network-inline-actions" },
        button(tr("다시 실행"), async () => {
          try {
            network.message = tr("재실행 중…");
            renderPanel();
            await api["network-replay"](entry.id);
            network.message = tr("재실행했습니다.");
          } catch (error) {
            network.message = error.message;
          }
          renderPanel();
        }, { disabled: !entry.replayable }),
        button(tr("코스에 추가"), () => addEntryToCourse(entry), { title: tr("저장된 엔드포인트를 선택한 코스에 삽입") }),
        button(tr("이 응답을 Mock 규칙으로"), () => beginMockCapture(entry), { disabled: !entry.response?.status || entry.response?.bodyTruncated,
          title: tr("JSON 응답을 Mock 규칙으로 변환") }),
        button(tr("cURL 복사"), () => copy(curlFor(entry), tr("cURL을 복사했습니다."))),
      ),
    ),
    h("div", { class: "subtabs network-detail-tabs" }, tabs.map(([id, label]) =>
      button(label, () => {
        network.tab = id;
        network.responseQuery = "";
        renderPanel();
      }, { class: network.tab === id ? "active" : "", "aria-current": network.tab === id }),
    )),
    h("div", { class: "network-detail-body" }, content),
  );
}

function renderJar() {
  if (!network.jar) return null;
  return h("div", { class: "network-jar-overlay" },
    h("div", { class: "network-jar" },
      h("div", { class: "network-jar-head" },
        h("div", {}, h("strong", { text: "Cookie Jar" }), h("span", { text: `${network.jar.length} cookies` })),
        h("div", { class: "network-inline-actions" },
          button(tr("모두 삭제"), () => modal(tr("쿠키 모두 삭제"),
            h("p", { text: network.jarKept ? tr`저장된 쿠키 ${network.jar.length}개를 삭제할까요? 쿠키로 유지되던 로그인이 모두 풀립니다.`
              : tr("전에 저장한 쿠키까지 모두 삭제할까요? 쿠키로 유지되던 로그인이 모두 풀립니다.") }),
            async () => {
              await api["cookie-clear"]();
              network.jar = [];
              network.message = tr("Cookie Jar를 비웠습니다.");
              renderPanel();
            }, tr("모두 삭제")), { disabled: network.jarKept && !network.jar.length }),
          button(tr("닫기"), () => { network.jar = null; renderPanel(); }),
        ),
      ),
      network.jarKept ? null : h("p", { class: "network-jar-note", text: tr("키체인에서 암호화 키를 읽지 못했어요. 그래서 이번에는 쿠키를 저장하지 않고, 전에 저장한 쿠키도 쓰지 않아요. 앱을 다시 켜면 키를 다시 읽어요.") }),
      cookieTable(network.jar),
    ),
  );
}

function showNetworkMenu(event, entry) {
  openMenu(requestName(entry), [
    button(tr("코스에 추가"), () => addEntryToCourse(entry)),
    button(tr("이 응답을 Mock 규칙으로"), () => beginMockCapture(entry), {
      disabled: !entry.response?.status || entry.response?.bodyTruncated,
    }),
    button(tr("cURL 복사"), () => copy(curlFor(entry), tr("cURL을 복사했습니다."))),
  ], event);
}
function renderPanel() {
  updateNetworkButton();
  const root = document.getElementById("networkDrawer");
  if (!root) return;
  root.hidden = !network.open;
  if (!network.open) return root.replaceChildren(); // Drawn again when it opens, in the language of then.
  const search = root.querySelector(".network-toolbar input[type=search]");
  const searching = document.activeElement === search ? search.selectionEnd : null;
  const entries = filteredEntries();
  if (network.selected && !network.entries.some((entry) => entry.id === network.selected)) network.selected = null;
  root.replaceChildren(...[
    h("div", { class: "network-toolbar" },
      h("strong", { text: "Track" }),
      h("input", {
        type: "search",
        placeholder: tr("URL, 이름, 상태 검색"),
        value: network.filter,
        onInput: (event) => {
          network.filter = event.target.value;
          renderList();
        },
      }),
      h("select", { "aria-label": tr("메서드 필터"), onChange: (event) => { network.method = event.target.value; renderPanel(); } },
        ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((value) =>
          h("option", { value, text: value === "ALL" ? tr("모든 메서드") : value, selected: network.method === value ? "selected" : null }),
        ),
      ),
      h("select", { "aria-label": tr("응답 상태 필터"), onChange: (event) => { network.status = event.target.value; renderPanel(); } },
        ["ALL", "2xx", "3xx", "4xx", "5xx", "ERR"].map((value) =>
          h("option", { value, text: value === "ALL" ? tr("모든 상태") : value, selected: network.status === value ? "selected" : null }),
        ),
      ),
      h("span", { class: "network-count", text: `${entries.length}/${network.entries.length}` }),
      h("span", { class: "track-proxy-status", text: network.proxy?.enabled
        ? "Proxy " + network.proxy.url : tr("Proxy 꺼짐") }),
      button(tr("Mock Proxy 연결"), connectProxy, { title: tr("로컬 Mock Proxy 연결 및 Upstream 설정") }),
      button("Cookie Jar", async () => {
        try {
          network.jarKept = await api["cookies-kept"]();
          network.jar = await api["cookie-jar"]();
        } catch (error) {
          network.message = error.message;
        }
        renderPanel();
      }),
      button(tr("기록 지우기"), () => modal(tr("Track 기록 지우기"),
        h("p", { text: tr`요청 기록 ${network.entries.length}개를 모두 지울까요? 되돌릴 수 없습니다. 컬렉션에 저장한 요청은 그대로입니다.` }),
        async () => {
          await api["network-clear"]();
          window.dispatchEvent(new Event("free-rider:track-cleared"));
          network.entries = [];
          network.selected = null;
          network.message = tr("Track 기록을 지웠습니다.");
          renderPanel();
        }, tr("모두 지우기")), { disabled: !network.entries.length }),
      button("", () => { network.open = false; renderPanel(); }, { class: "network-close icon-button", "data-lucide": "x", title: tr("Track 닫기"), "aria-label": tr("Track 닫기") }),
    ),
    network.message ? h("div", { class: "network-message", text: network.message }) : null,
    h("div", { class: "network-columns" },
      listView(entries),
      renderDetail(selectedEntry()),
    ),
    renderJar(),
  ].filter(Boolean));
  if (searching !== null) {
    const next = root.querySelector(".network-toolbar input[type=search]");
    next.focus();
    next.setSelectionRange(searching, searching);
  }
}
function renderList() {
  const entries = filteredEntries();
  document.querySelector("#networkDrawer .network-list")?.replaceWith(listView(entries));
  const count = document.querySelector("#networkDrawer .network-count");
  if (count) count.textContent = `${entries.length}/${network.entries.length}`;
}
function listView(entries) {
  return h("div", { class: "network-list" },
    h("div", { class: "network-row network-list-head" },
      h("span", { text: "Method" }),
      h("span", { text: "Status" }),
      h("span", { text: "Name" }),
      h("span", { text: "Size" }),
      h("span", { text: "Time" }),
    ),
    entries.length ? entries.map((entry) => {
      const status = entry.response?.status || 0;
      return h("button", {
        class: `network-row network-entry ${network.selected === entry.id ? "selected" : ""}`,
        title: entry.request?.url || "",
        onContextMenu: (event) => {
          event.preventDefault();
          network.selected = entry.id;
          network.tab = "response";
          renderPanel();
          showNetworkMenu(event,entry);
        },
        onClick: () => {
          network.selected = entry.id;
          network.tab = "response";
          network.responseQuery = "";
          renderPanel();
        },
      },
        h("span", { class: `network-method ${String(entry.request?.method || "GET").toLowerCase()}`, text: entry.request?.method || "GET" }),
        h("span", { class: statusClass(status), text: status || "ERR" }),
        h("span", { class: "network-name" },
          h("strong", { text: requestName(entry) }),
          h("small", { text: `${entry.source === "mock-proxy" ? (entry.mode === "mock" ? "Mock" : "Proxy") + " · " : ""}${entry.collectionTitle || "Local"} · ${new Date(entry.at).toLocaleTimeString(locale())}` }),
        ),
        h("span", { text: formatBytes(entry.response?.bytes) }),
        h("span", { text: `${entry.response?.elapsed || 0} ms` }),
      );
    }) : h("div", { class: "network-empty-list", text: network.entries.length ? tr("필터와 일치하는 요청이 없습니다.") : tr("요청을 보내거나 Mock Proxy를 연결하면 Track 기록이 쌓입니다.") }),
  );
}

function install() {
  const toolbar = document.querySelector(".toolbar-actions");
  if (toolbar && !document.getElementById("networkButton")) {
    const control = button("Track", () => {
      network.open = !network.open;
      if (network.open && !network.selected && network.entries[0]) network.selected = network.entries[0].id;
      renderPanel();
      if (network.open) void refreshProxy();
    }, { id: "networkButton", title: tr("Track · 요청 추적") });
    toolbar.append(control);
  }
  if (!document.getElementById("networkDrawer")) document.body.append(h("section", { id: "networkDrawer", class: "network-drawer", hidden: "hidden", "aria-label": tr("Track · 요청 추적") }));
  api["network-history"]().then((entries) => {
    network.entries = Array.isArray(entries) ? entries.slice(0, 200) : [];
    updateNetworkButton();
  }).catch((error) => {
    network.message = error.message;
  });
  window.addEventListener("free-rider:track-proxy-updated", () => { void refreshProxy(); });
  window.addEventListener("free-rider:language", () => {
    document.getElementById("networkButton").title = tr("Track · 요청 추적");
    document.getElementById("networkDrawer").setAttribute("aria-label", tr("Track · 요청 추적"));
    network.message = "";
    renderPanel();
  });
  void refreshProxy();
  api.onNetworkEntry((entry) => {
    network.entries = [entry, ...network.entries.filter((item) => item.id !== entry.id)].slice(0, 200);
    if (network.open) network.selected = entry.id;
    renderPanel();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && network.open && !document.querySelector("dialog[open], :popover-open")) {
      network.open = false;
      renderPanel();
    }
  });
  renderPanel();
}

Promise.resolve(window.appReady).catch(() => {}).finally(install);
