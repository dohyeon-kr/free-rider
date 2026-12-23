import { $, button, el } from "./dom.js";
import { action, modal, status } from "./dialog.js";
import { locale, tr } from "../i18n.mjs";

const api = window.client;
let state = null;
let noticeOpen = false;
let noticeShown = false; // A state sent before the app heard of it must not open it again.

const DEFAULT_URL = "http://127.0.0.1:48173/mcp";
// How each tool is told about the server. [id, name, where it goes, text to copy]
const clients = (url) => [
  ["claude", "Claude Code", tr("터미널에서 한 번 실행해요."), `claude mcp add --transport http --scope user free-rider ${url}`],
  ["codex", "Codex", tr("터미널에서 한 번 실행해요."), `codex mcp add free-rider --url ${url}`],
  ["cursor", "Cursor", tr`${"~/.cursor/mcp.json"} 파일에 넣어요.`, JSON.stringify({ mcpServers: { "free-rider": { url } } }, null, 2)],
  ["vscode", "VS Code", tr`${".vscode/mcp.json"} 파일에 넣어요.`, JSON.stringify({ servers: { "free-rider": { type: "http", url } } }, null, 2)],
  ["other", tr("그 밖"), tr("Streamable HTTP를 쓰는 MCP 도구에 이 주소를 넣어요."), url],
];

function toolLabel(name) {
  return {
    list_collections: tr("컬렉션 목록 보기"),
    get_collection: tr("컬렉션 설정 보기"),
    set_collection: tr("컬렉션 만들기·바꾸기"),
    set_folder: tr("폴더 만들기·바꾸기"),
    list_environments: tr("환경 목록 보기"),
    set_environment: tr("환경 만들기·바꾸기"),
    list_requests: tr("요청 목록 보기"),
    get_request: tr("요청 보기"),
    set_request: tr("요청 만들기·바꾸기"),
    import_curl: tr("cURL로 요청 만들기"),
    send_request: tr("저장한 요청 보내기"),
    send_concurrent: tr("동시 요청 보내기"),
    get_concurrent_result: tr("동시 요청 결과 보기"),
    stop_concurrent: tr("동시 요청 멈추기"),
    get_last_response: tr("마지막 응답 보기"),
    check_responses: tr("응답과 명세 비교"),
    get_collection_interceptors: tr("스크립트 보기"),
    set_collection_interceptors: tr("스크립트 바꾸기"),
    list_courses: tr("코스 목록 보기"),
    get_course: tr("코스 보기"),
    set_course: tr("코스 만들기·바꾸기"),
    delete_course: tr("코스 지우기"),
    ride_course: tr("코스 실행"),
    get_openapi_spec: tr("OpenAPI 명세 보기"),
    set_openapi_source: tr("OpenAPI 연결"),
    unlink_openapi: tr("OpenAPI 연결 끊기"),
    review_openapi: tr("OpenAPI 변경 검토"),
    apply_openapi_review: tr("OpenAPI 변경 반영"),
    get_mock_server: tr("Mock 서버 상태 보기"),
    list_mock_rules: tr("Mock 규칙 보기"),
    start_mock_server: tr("Mock 서버 켜기"),
    stop_mock_server: tr("Mock 서버 끄기"),
    select_mock_scenario: tr("Mock 시나리오 고르기"),
    set_mock_scenario: tr("Mock 시나리오 만들기·바꾸기"),
    delete_mock_scenario: tr("Mock 시나리오 지우기"),
    set_mock_rule: tr("Mock 규칙 만들기·바꾸기"),
    delete_mock_rule: tr("Mock 규칙 지우기"),
    create_mock_from_history: tr("응답으로 Mock 규칙 만들기"),
    list_network_history: tr("보낸 요청 목록 보기"),
    get_network_entry: tr("보낸 요청 보기"),
    get_git_status: tr("Git 상태 보기"),
    commit_collection: tr("Git 커밋"),
    export_collection: tr("컬렉션 파일로 받기"),
    delete_item: tr("항목 지우기"),
  }[name] || name;
}
const kindLabel = (kind) => ({
  request: tr("요청 바꾸기"),
  course: tr("코스 바꾸기"),
  environment: tr("환경 값 바꾸기"),
  collection: tr("컬렉션 설정 바꾸기"),
  mock: tr("Mock 규칙 바꾸기"),
  openapi: tr("OpenAPI 연결과 변경"),
})[kind] || kind;

async function copy(text) {
  await api.copy(text);
  status(tr("복사했어요."));
}
const change = (run) => action(async () => show(await run()));
const toggle = (enabled) => change(() => api["mcp-toggle"](enabled));

// ---- Bottom bar ----

function drawButton() {
  const node = $("mcpButton");
  if (!node || !state) return;
  const starting = state.enabled && !state.running && !state.problem;
  const failed = state.enabled && !state.running && !starting;
  node.dataset.state = state.running ? "on" : failed ? "failed" : "off";
  node.textContent = state.running ? tr("MCP 켜짐") : starting ? tr("MCP 켜는 중") : failed ? tr("MCP 안 켜짐") : tr("MCP 꺼짐");
  node.title = failed ? state.problem : tr("AI 도구 연결 · 켜고 끄기");
}

// ---- The one-time note that MCP is on ----

function drawNotice() {
  if (state?.notice && state.running && document.visibilityState === "visible" && !noticeShown) {
    noticeOpen = noticeShown = true;
    api["mcp-notice-seen"]().catch((error) => status(error.message));
  }
  document.getElementById("mcpNotice")?.remove();
  if (!noticeOpen || !state?.running) return;
  const close = () => {
    noticeOpen = false;
    drawNotice();
  };
  document.body.append(el("section", { id: "mcpNotice", "aria-label": tr("MCP 안내") },
    el("p", {}, el("strong", { text: tr("MCP가 켜져 있어요") }),
      " " + tr("이 컴퓨터의 AI 도구가 컬렉션을 읽고 요청을 보낼 수 있어요. 끄고 켜는 곳은 오른쪽 아래 MCP예요.")),
    el("div", { class: "actions" },
      button(tr("연결 방법"), () => { close(); openMcp(); }),
      button(tr("끄기"), () => { close(); toggle(false); }),
      button(tr("닫기"), close, { class: "quiet" }))));
}

// ---- MCP dialog ----

let client = "claude";
function statusPart() {
  const root = el("section", { id: "mcpStatus" });
  root.append(
    el("label", {},
      el("input", { id: "mcpEnabled", type: "checkbox", checked: state.enabled, onChange: (event) => toggle(event.target.checked) }),
      tr("MCP 켜기")),
    el("p", { class: "hint", text: tr("켜 두면 앱을 열 때마다 저절로 켜져요. 끄면 다시 켤 때까지 꺼져 있어요.") }));
  if (state.unreadable)
    root.append(el("p", { class: "error", id: "mcpUnreadable", text: tr("설정 파일을 읽지 못해서 MCP를 꺼 두었어요. 쓰려면 다시 켜요.") }));
  if (state.enabled && state.problem)
    root.append(el("div", { class: "mcp-problem" },
      el("p", { class: "error", role: "alert", text: state.problem }),
      button(tr("다시 켜기"), () => toggle(true), { id: "mcpRetry" })));
  return root;
}
function connectPart() {
  const list = clients(state.url || DEFAULT_URL);
  const [, , where, text] = list.find(([id]) => id === client);
  return el("section", { id: "mcpConnect" },
    el("h3", { text: tr("AI 도구에 연결하기") }),
    el("div", { class: "subtabs" }, list.map(([id, label]) => button(label, () => { client = id; redraw(); }, {
      class: id === client ? "active" : "", "aria-current": String(id === client), "data-client": id,
    }))),
    el("p", { class: "hint", text: where }),
    el("div", { class: "mcp-snippet" },
      el("pre", { class: "code-block", tabIndex: 0, text }),
      button(tr("복사"), () => action(() => copy(text)), { id: "mcpCopy" })));
}
function safetyPart() {
  return el("section", {},
    el("h3", { text: tr("앱에서 먼저 묻는 일") }),
    el("p", { class: "hint", text: tr("지우기, 커밋, 스크립트 바꾸기, 요청이 가는 주소 바꾸기, OAuth 로그인 창 열기는 할 때마다 물어요. 컬렉션에서 처음 쓰는 주소로 보낼 때와 직접 만든 것이나 변수 값을 바꿀 때도 물어요.") }),
    el("p", { class: "hint", text: tr("이 컴퓨터의 프로그램만 연결할 수 있고 웹페이지는 막아요. 저장한 인증값, 환경 값, 쿠키는 찾아서 가려요. 서버나 스크립트가 다른 모양으로 바꾼 값과 아주 짧은 값은 못 가릴 수 있어요.") }),
    state.remembered.length ? el("div", { class: "mcp-remembered" },
      el("p", { class: "hint", text: tr`앱을 끌 때까지 묻지 않는 일: ${state.remembered.map(kindLabel).join(", ")}` }),
      button(tr("다시 묻기"), () => change(() => api["mcp-forget"]()), { class: "text-button", id: "mcpForget" })) : null);
}
function outcome(entry) {
  if (entry.undone) return tr("되돌렸어요");
  if (entry.ok) return "";
  if (entry.approval === "refused") return tr("거절했어요");
  if (entry.approval === "timeout") return tr("답이 없어 거절했어요");
  return tr("실패");
}
function activityPart() {
  return el("section", { id: "mcpActivity" },
    el("h3", { text: tr("최근에 한 일") }),
    state.activity.length ? el("ul", {}, state.activity.map((entry) => el("li", {},
      el("time", { text: new Date(entry.at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) }),
      el("div", {},
        el("span", { text: toolLabel(entry.tool) + (entry.count > 1 ? ` ×${entry.count}` : "") }),
        el("span", { class: "hint", text: [entry.target, entry.client].filter(Boolean).join(" · ") })),
      outcome(entry) ? el("span", { class: entry.ok ? "hint" : "error", title: entry.error, text: outcome(entry) }) : null,
      entry.canUndo ? button(tr("되돌리기"), () => change(async () => {
        const next = await api["mcp-undo"](entry.id);
        status(tr("바뀌기 전으로 되돌렸어요."));
        return next;
      }), { class: "text-button", "data-undo": entry.id }) : null)))
      : el("p", { class: "hint", text: tr("아직 없어요. AI 도구가 한 일이 여기에 나와요. 앱을 끄면 지워져요.") }));
}
function redraw() {
  const root = document.getElementById("mcpDialog");
  if (!root || !$("dialog").open) return;
  // Keep the keyboard where it was; the list below may have grown meanwhile.
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  const find = (node) => node?.id ? "#" + node.id : node?.dataset.client ? `[data-client="${node.dataset.client}"]` : "";
  const wanted = find(focused), top = $("dialog").scrollTop;
  root.replaceChildren(statusPart(), connectPart(), safetyPart(), activityPart());
  if (wanted) root.querySelector(wanted)?.focus();
  $("dialog").scrollTop = top;
}
export function openMcp() {
  if (!state) return;
  noticeOpen = false; // Everything the note says is in here.
  drawNotice();
  modal("MCP", el("div", { id: "mcpDialog" }), () => true, tr("닫기"));
  redraw();
}
// One line in Settings that says where it stands and leads to the rest.
export function mcpSetting() {
  const text = !state ? "" : state.running ? tr("켜져 있어요. AI 도구가 이 앱을 쓸 수 있어요.")
    : state.enabled && !state.problem ? tr("켜는 중이에요.")
    : state.enabled ? tr("켜 두었지만 시작하지 못했어요.") : tr("꺼져 있어요.");
  return el("div", { class: "field" },
    el("span", { text: "MCP" }),
    el("div", { class: "mcp-setting" },
      el("span", { text }),
      button(tr("MCP 열기"), openMcp, { id: "openMcp" })));
}

// ---- Asking before something risky ----

let asked = "";
function drawApproval() {
  const request = state?.approval;
  let node = document.getElementById("mcpApproval");
  if (!request) {
    asked = "";
    node?.close();
    node?.remove();
    return;
  }
  if (request.id === asked) return;
  asked = request.id;
  node?.remove();
  const answer = (allowed, remember = false) => {
    if (asked !== request.id) return;
    api["mcp-answer"](request.id, allowed, remember).catch((error) => status(error.message));
  };
  const remember = el("input", { id: "mcpRemember", type: "checkbox" });
  const allow = button(tr("허용"), () => answer(true, remember.checked), {
    id: "mcpAllow", disabled: true, class: request.kind === "delete" ? "danger-fill" : "",
  });
  const refuse = button(tr("거절"), () => answer(false), { id: "mcpRefuse" });
  // The address, the buttons and the question stay in sight; the rest scrolls.
  node = el("dialog", { id: "mcpApproval", "aria-labelledby": "mcpApprovalTitle" },
    el("p", { class: "hint", text: request.kind === "moved" ? tr("보내기 전에 확인해요") : tr`${request.client || tr("AI 도구")}에서 허용을 기다려요` }),
    el("h2", { id: "mcpApprovalTitle", text: request.title }),
    request.address ? el("p", { id: "mcpApprovalAddress", dir: "ltr", text: request.address }) : null,
    el("div", { class: "mcp-approval-more", tabIndex: 0 },
      el("div", { class: "mcp-approval-lines" }, request.lines.map((text) => el("p", { text }))),
      request.detail ? el("pre", { class: "code-block", text: request.detail }) : null),
    request.remember ? el("label", {}, remember, tr`앱을 끌 때까지 "${kindLabel(request.kind)}"는 묻지 않기`) : null,
    el("p", { class: "hint", text: tr`${Math.max(1, Math.round((request.until - Date.now()) / 1000))}초 안에 답하지 않으면 거절해요.` }),
    el("div", { class: "dialog-actions" }, refuse, allow));
  node.addEventListener("cancel", (event) => {
    event.preventDefault();
    answer(false);
  });
  // Ctrl+Enter was meant for sending a request, not as an answer.
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.preventDefault();
  });
  document.body.append(node);
  node.showModal();
  refuse.focus();
  // It can open right under a click that was meant for something else.
  setTimeout(() => { allow.disabled = false; }, 500);
}

function show(next) {
  if (next && typeof next === "object") state = next;
  drawButton();
  drawNotice();
  redraw();
  drawApproval();
}
async function refresh() {
  try {
    show(await api["mcp-state"]());
  } catch (error) {
    status(tr`MCP 상태를 읽지 못했어요: ${error.message}`);
  }
}

if (api.onMcpChanged) {
  $("mcpButton").onclick = openMcp;
  api.onMcpChanged(show);
  document.addEventListener("visibilitychange", drawNotice);
  window.addEventListener("free-rider:language", () => { asked = ""; show(state); });
  void refresh();
}
