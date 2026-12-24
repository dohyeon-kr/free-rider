// Concurrent requests: one saved request sent many times at once, and what came back.
// It takes the place of the request in its tab. The sending is done in main (modules/concurrent).
import { button, el, field, icon, select, textarea } from "./dom.js";
import { action, modal, showError, status } from "./dialog.js";
import { headerList, numberedLines, statusLine } from "./response-parts.js";
import { onlyReads } from "./response-log.mjs";
import { binaryType } from "./response-text.mjs";
import { formatJson } from "../modules/runner/json-text.mjs";
import { parseRows } from "../modules/concurrent/data.mjs";
import { DEFAULTS, EXPECT_TARGETS, MOST_AT_ONCE, MOST_REQUESTS, readOptions } from "../modules/concurrent/options.mjs";
import { summarize } from "../modules/concurrent/results.mjs";
import { language, locale, tr } from "../i18n.mjs";

const api = window.client;
// Numbers and choices are remembered per request on this computer. The list is not: it may
// hold tokens. Nothing of this is in the workspace file, so older versions read it as before.
const STORAGE = "free-rider.concurrent.";
const OVER = ["done", "stopped", "failed"];

const panels = new Map(); // Request → what its screen shows.
const byRun = new Map(), early = new Map(); // An event may be here before the answer that names its run.
let sendingIn = null;

const number = (value, digits = 0) => value.toLocaleString(locale(), { maximumFractionDigits: digits });
const ms = (value) => value === null || value === undefined ? "–" : `${number(value, value < 1 ? 2 : value < 10 ? 1 : 0)} ms`;
const tone = ({ state, status: code }) => state !== "done" ? "lost" : code >= 500 ? "bad" : code >= 400 ? "warn" : code >= 300 ? "info" : "ok";

function panelOf(id, method) {
  if (!panels.has(id)) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE + id)); } catch {}
    panels.set(id, {
      id, open: false, list: "", listOpen: false, run: null, before: null, chosen: null, only: null, part: "body", loose: true, preparing: false,
      ...DEFAULTS, expect: onlyReads(method) ? null : { target: "2xx", op: "exactly", count: 1 }, ...saved,
    });
  }
  return panels.get(id);
}
function remember({ id, mode, concurrency, total, expect, loose }) {
  try { localStorage.setItem(STORAGE + id, JSON.stringify({ mode, concurrency, total, expect, loose })); } catch {}
}

export const isConcurrentOpen = (id) => panels.get(id)?.open === true;
export function openConcurrent(id, method) { panelOf(id, method).open = true; }

function receive(event) {
  const panel = byRun.get(event.id);
  if (!panel) {
    early.set(event.id, [...(early.get(event.id) || []), event]);
    return;
  }
  const { run } = panel;
  if (event.seq <= run.seq) return; // It is in what this page got when it took the run over.
  if (event.rows) Object.assign(run, event);
  else {
    if (!OVER.includes(run.phase)) run.phase = event.phase;
    for (const [index, row] of Object.entries(event.changed || {})) run.rows[index] = row;
    Object.assign(run.samples, event.samples);
    if (event.connections !== undefined) run.connections = event.connections;
    if (event.prepared !== undefined) run.prepared = event.prepared;
    if (event.waitsForToken !== undefined) run.waitsForToken = event.waitsForToken;
  }
  const over = OVER.includes(run.phase);
  if (over) {
    byRun.delete(event.id);
    sendingIn = null;
    status(run.phase === "done" && run.rows.every(({ state }) => state === "failed") ? tr("동시 요청을 하나도 보내지 못했어요.") : run.phase === "done" ? tr("동시 요청을 다 보냈어요.") : run.phase === "stopped" ? tr("동시 요청을 멈췄어요.") : run.error);
    if (run.phase === "failed") showError(run.error);
  }
  panel.draw?.(event.changed ? Object.keys(event.changed) : null);
  if (over) panel.view?.lead();
}
api.onConcurrentEvent?.(receive);

// Shows a run in its panel from now on, with what was heard about it before.
function show(panel, run) {
  Object.assign(panel, { run, chosen: null, only: null });
  byRun.set(run.id, panel);
  sendingIn = panel;
  for (const event of early.get(run.id) || []) receive(event);
  early.clear();
}
// The page was opened again while main went on sending. `id` as in concurrentView().
export function takeOverConcurrent(id, run) {
  const panel = panelOf(id, run.sent.targets[0].method);
  panel.open = true;
  show(panel, run);
  panel.draw?.();
}

/* ---- Before sending ---- */

const targetNames = () => ({ "2xx": tr("성공(2xx) 응답"), distinct: tr("서로 다른 성공 응답"), "4xx": tr("4xx 응답"), "5xx": tr("5xx 응답") });
const opNames = () => ({ exactly: tr("정확히"), atMost: tr("많아야"), atLeast: tr("적어도") });
const targetName = (target) => targetNames()[target] || tr`${target} 응답`;

const scriptNote = ({ scriptMoves }) => scriptMoves ? tr("주소는 스크립트가 정해요. 경로와 쿼리는 요청마다 다를 수 있지만, 여기 적힌 메서드와 서버로만 보내요.") : tr("스크립트가 여기 적힌 메서드, 서버, 경로를 바꾸면 보내지 않아요. 주소의 ? 뒤에 붙는 쿼리는 바뀔 수 있어요.");

// What is about to happen, before anything is sent. Asked every time.
function question(plan) {
  const { targets, total, concurrency, mode } = plan;
  const far = targets.some(({ local }) => !local), writing = [...new Set(targets.map(({ method }) => method).filter((method) => !onlyReads(method)))];
  const warnings = [
    far ? tr("이 컴퓨터가 아닌 서버로 보내요. 보내도 되는 서버인지 확인해요.") : "",
    writing.length ? tr`${writing.join(", ")} 요청은 서버의 데이터를 바꿀 수 있어요. ${total}번 처리될 수 있어요.` : "",
  ].filter(Boolean);
  return el("div", { class: "concurrent-question" },
    el("ul", { class: "concurrent-targets" }, targets.map(({ method, origin, path, paths, count, passedTo }) => el("li", {},
      el("span", { class: "method " + method, text: method }),
      el("span", { class: "concurrent-address" }, el("strong", { text: origin }), path, paths > 1 ? el("span", { class: "muted", text: " " + tr`외 주소 ${paths - 1}개` }) : null),
      el("span", { class: "concurrent-count", text: tr`${count}개` }),
      passedTo ? el("span", { class: "hint concurrent-passed", text: tr`Mock 서버가 ${passedTo}(으)로 넘겨요.` }) : null))),
    el("p", { text: mode === "race" ? tr`${total}개를 한꺼번에 보내요.` : tr`동시에 ${concurrency}개씩, 모두 ${total}개를 보내요.` }),
    plan.tokenFrom ? el("p", { text: tr`먼저 ${plan.tokenFrom}에서 OAuth 2.0 토큰을 한 번 받아요.` }) : null,
    warnings.length ? el("div", { class: "concurrent-warning", role: "alert" }, icon("triangle-alert"), el("div", {}, warnings.map((text) => el("p", { text })))) : null,
    plan.script ? el("p", { class: "hint", text: scriptNote(plan) }) : null);
}

async function begin(panel, config) {
  if (sendingIn) throw Error(tr("동시 요청을 이미 보내고 있어요."));
  const rows = parseRows(panel.list), options = readOptions(panel);
  const plan = await api["concurrent-plan"]({ ...config, options, rows });
  modal(tr`요청 ${plan.total}개를 보낼까요?`, question(plan), async () => {
    const shown = panel.run;
    panel.preparing = true;
    panel.draw?.();
    try {
      const run = await api["concurrent-start"](plan.id); // What was just read, whatever has changed since.
      if (shown && shown.phase === "done") panel.before = { options: shown.options, sent: sentKey(shown), summary: summarize(shown.rows, { expect: shown.options.expect }) };
      status(tr`요청 ${plan.total}개를 보내는 중…`);
      show(panel, run);
    } finally {
      panel.preparing = false;
      panel.draw?.();
      setTimeout(() => panel.view?.lead()); // The question is closed by then.
    }
  }, tr`${plan.total}개 보내기`);
}
const sentKey = ({ sent }) => JSON.stringify([sent.environment, sent.targets.map(({ method, origin, path, paths }) => [method, origin, path, paths])]);
const halt = (panel) => action(() => api["concurrent-stop"](panel.run.id));

// For the shortcut that stops a request. False when nothing is being sent.
export function stopConcurrent() {
  if (!sendingIn?.run || OVER.includes(sendingIn.run.phase)) return false;
  void halt(sendingIn);
  return true;
}

/* ---- The screen ---- */

// config() is what Send would use now: the request on the screen, its collection and environment.
export function concurrentView({ id, request, place, environmentName, config, close }) {
  const panel = panelOf(id, request.method);
  if (panel.view?.language !== language()) panel.view = build(panel);
  panel.view.show({ request, place, environmentName, config, close: () => { panel.open = false; close(); } });
  return panel.view.root;
}
export const focusConcurrent = (id) => panels.get(id)?.view?.enter();

function build(panel) {
  let now = {};
  const root = el("div", { class: "concurrent", "data-view": "concurrent" });
  const placeText = el("span", { class: "request-place" }), title = el("strong", { class: "visually-hidden", role: "heading", "aria-level": "1" });
  const back = button("", () => now.close(), { class: "quiet concurrent-back" });
  back.append(icon("arrow-left"), el("span", { text: tr("요청으로 돌아가기") }));
  const method = el("span", { class: "method" }), url = el("code", {}), environment = el("span", { class: "pill" });
  const setup = el("div", { class: "concurrent-setup" }), results = el("div", { class: "concurrent-results" });
  root.append(
    el("div", { class: "request-heading" }, placeText, title, el("div", { class: "request-heading-actions" }, back)),
    el("div", { class: "concurrent-target" }, method, url, environment),
    setup, results);

  const change = (part) => {
    Object.assign(panel, part);
    remember(panel);
    drawSetup();
  };
  const running = () => panel.preparing || (panel.run && !OVER.includes(panel.run.phase));

  // Built once: the numbers being typed must not lose their place.
  const amount = (name, most, label) => el("input", {
    type: "number", min: 1, max: most, value: panel[name], "data-name": name, "aria-label": label,
    onInput: (event) => { change({ [name]: event.target.value === "" ? "" : Number(event.target.value) }); },
  });
  const modes = el("div", { class: "subtabs", role: "group", "aria-label": tr("보내는 방법") },
    [["race", tr("한꺼번에 보내기")], ["steady", tr("이어서 보내기")]].map(([mode, label]) => button(label, () => change({ mode }), { "data-mode": mode })));
  const about = el("p", { class: "hint" });
  const atOnce = field(tr("동시에"), amount("concurrency", MOST_AT_ONCE, tr("동시에 보내는 개수")));
  const total = field(tr("모두"), amount("total", MOST_REQUESTS, tr("모두 보내는 개수")));
  const code = el("input", { type: "number", min: 100, max: 599, "aria-label": tr("상태 코드"), class: "concurrent-code",
    onInput: (event) => change({ expect: { ...panel.expect, target: event.target.value } }) });
  const wanted = select("", [["", tr("정하지 않기")], ...EXPECT_TARGETS.map((target) => [target, targetNames()[target]]), ["code", tr("상태 코드 직접 쓰기")]], (target) => {
    change({ expect: target ? { op: "exactly", count: 1, ...panel.expect, target: target === "code" ? "409" : target } : null });
  }, { "aria-label": tr("통과 조건으로 셀 응답") });
  const op = select("exactly", Object.entries(opNames()), (value) => change({ expect: { ...panel.expect, op: value } }), { "aria-label": tr("통과 조건 비교") });
  const count = el("input", { type: "number", min: 0, max: MOST_REQUESTS, "aria-label": tr("통과 조건 개수"),
    onInput: (event) => change({ expect: { ...panel.expect, count: event.target.value === "" ? "" : Number(event.target.value) } }) });
  const expectation = el("div", { class: "field concurrent-expect", role: "group", "aria-label": tr("통과 조건") }, el("span", { text: tr("통과 조건") }),
    el("div", {}, wanted, code, op, count, el("span", { class: "concurrent-unit", text: tr("개") })));
  const listButton = button("", () => { panel.listOpen = !panel.listOpen; drawSetup(); if (panel.listOpen) listText.focus(); }, { class: "concurrent-list-button" });
  const listLabel = el("span");
  listButton.append(listLabel, icon("chevron-down"));
  const list = el("div", { class: "field" }, el("span", { text: tr("요청마다 다른 값") }), listButton);
  const go = button("", () => running() ? halt(panel) : action(() => begin(panel, now.config())), { class: "primary", id: "sendConcurrent" });
  const listText = textarea(panel.list, (value) => { panel.list = value; drawSetup(); }, {
    "aria-label": tr("요청마다 다른 값 목록"), placeholder: "email,token\nkim@example.com,token-1\nlee@example.com,token-2",
  });
  const picker = el("input", { type: "file", accept: ".csv,.tsv,.json,.txt", hidden: true, onChange: () => action(async () => {
    const [file] = picker.files;
    picker.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) throw Error(tr("목록은 5MB 이하여야 해요."));
    panel.list = listText.value = await file.text();
    drawSetup();
  }) });
  const listNote = el("p", { class: "hint", role: "status" });
  const listEditor = el("div", { class: "concurrent-list" },
    el("p", { class: "hint", text: tr("CSV나 JSON 목록을 붙여넣으면 요청 하나가 한 줄씩 써요. 첫 줄의 이름을 {{token}}처럼 요청에 적어요. {{$index}}는 1부터 매기는 순번이에요.") }),
    listText,
    el("div", { class: "actions" }, button(tr("파일 열기"), () => picker.click()), button(tr("지우기"), () => { panel.list = listText.value = ""; drawSetup(); }, { class: "quiet" }), listNote, picker),
    el("p", { class: "hint", text: tr("목록에는 토큰이 들어갈 수 있어서 저장하지 않아요. 앱을 닫으면 지워요.") }));
  setup.append(el("div", { class: "concurrent-modes" }, modes, about), el("div", { class: "concurrent-fields" }, atOnce, total, expectation, list, go), listEditor);

  function drawSetup() {
    const busy = running(), race = panel.mode === "race";
    for (const node of modes.children) {
      const on = node.dataset.mode === panel.mode;
      node.className = on ? "active" : "";
      node.setAttribute("aria-pressed", String(on));
    }
    about.textContent = race ? tr("모두 같은 순간에 보내서, 한 번만 될 일이 두 번 되는지 봐요.") : tr("정한 개수를 동시에 유지하면서 보내서, 느려지는지 봐요.");
    total.hidden = race;
    const { expect } = panel, known = !expect || EXPECT_TARGETS.includes(expect.target);
    wanted.value = !expect ? "" : known ? expect.target : "code";
    code.hidden = known;
    op.hidden = count.hidden = expectation.querySelector(".concurrent-unit").hidden = !expect;
    if (expect) {
      op.value = expect.op;
      for (const [node, value] of [[count, expect.count], [code, expect.target]]) if (document.activeElement !== node) node.value = value;
    }
    let rows = [], problem = "";
    try { rows = parseRows(panel.list); } catch (error) { problem = error.message; }
    listLabel.textContent = problem ? tr("목록을 확인해요") : rows.length ? tr`${rows.length}줄` : tr("같은 값");
    listButton.setAttribute("aria-expanded", String(panel.listOpen));
    listEditor.hidden = !panel.listOpen;
    let all = null;
    try { all = readOptions(panel).total; } catch (error) { problem ||= error.message; }
    listNote.textContent = problem || (rows.length ? `${tr`${rows.length}줄`} · ${Object.keys(rows[0]).join(", ")}${all > rows.length ? " · " + tr("줄이 모자라면 처음부터 다시 써요.") : ""}` : "");
    listNote.classList.toggle("error", !!problem);
    for (const node of setup.querySelectorAll("input, select, textarea, button")) if (node !== go) node.disabled = !!busy;
    go.textContent = busy ? tr("멈추기") : all ? tr`${all}개 보내기` : tr("보내기");
    go.disabled = panel.preparing || (!busy && (!!problem || (sendingIn && sendingIn !== panel)));
    go.title = !busy && problem ? problem : !busy && sendingIn && sendingIn !== panel ? tr("다른 동시 요청이 끝난 뒤 보낼 수 있어요.") : "";
  }

  /* ---- Results ---- */

  // The request may have changed since: this is the one the results are of.
  const sentTo = el("div", { class: "concurrent-sent-to" });
  const verdict = el("div", { class: "concurrent-verdict", role: "status", tabIndex: -1 }), stats = el("dl", { class: "concurrent-stats" }), note = el("p", { class: "hint concurrent-note" });
  const statuses = el("div", { class: "concurrent-group-list" }), bodies = el("div", { class: "concurrent-group-list" });
  const loose = el("input", { type: "checkbox", checked: panel.loose, onChange: (event) => { panel.only = null; panel.loose = event.target.checked; remember(panel); drawResults(); } });
  const bodyCount = el("span");
  const listTitle = el("h2", { text: tr("보낸 순서") }), filter = button("", () => { panel.only = null; drawResults(); }, { class: "compare-chip" });
  const rowsView = el("div", { class: "concurrent-rows", role: "listbox", "aria-label": tr("보낸 요청") }), detail = el("div", { class: "concurrent-detail" });
  const axisEnd = el("span");
  const empty = el("div", { class: "empty-response" });
  const shown = el("div", { class: "concurrent-shown" },
    el("div", { class: "concurrent-top" }, sentTo, verdict, stats, note),
    el("div", { class: "concurrent-columns" },
      el("div", { class: "concurrent-groups" },
        el("h2", { text: tr("상태 코드") }), statuses,
        el("h2", {}, tr("응답 묶음"), bodyCount), el("label", { class: "hint", title: tr("보낼 때마다 바뀌는 시각과 id가 달라도 같은 응답으로 봐요") }, loose, tr("시각과 id는 빼고 묶기")), bodies),
      el("div", { class: "concurrent-list-side" },
        el("div", { class: "concurrent-list-head" }, listTitle, filter),
        el("div", { class: "concurrent-row concurrent-row-names", "aria-hidden": "true" }, el("span", { text: "#" }), el("span", { text: tr("보낸 시각") }), el("span", { text: tr("상태") }), el("span", { text: tr("걸린 시간") }), el("span", { class: "concurrent-axis" }, el("span", { text: "0" }), axisEnd)),
        rowsView, detail)));
  results.append(empty, shown);

  let drawnRun = null, nodes = [], order = [];
  const rowNode = (index) => {
    const node = el("div", { class: "concurrent-row", role: "option", tabIndex: -1, "data-index": index }, el("span", { text: index + 1 }), el("span"), el("span"), el("span"), el("span", { class: "concurrent-track" }, el("i")));
    node.addEventListener("click", () => choose(index));
    return node;
  };
  // Rows come in the order they were sent. Only what changed is drawn again.
  function drawRow(index) {
    const row = panel.run.rows[index];
    if (row.state === "waiting") return;
    if (!nodes[index]) {
      nodes[index] = rowNode(index);
      order.push(index);
      rowsView.append(nodes[index]);
    }
    const node = nodes[index], [, at, state, time, track] = node.children;
    node.dataset.tone = tone(row);
    at.textContent = row.sentAt === null ? "–" : "+" + ms(row.sentAt);
    state.textContent = row.state === "done" ? row.status : row.state === "sent" ? "…" : row.state === "lost" ? tr("응답 없음") : row.state === "failed" ? tr("못 보냄") : tr("안 보냄");
    state.classList.toggle("script-error", !!row.scriptError);
    state.title = row.scriptError || row.error || "";
    time.textContent = row.state === "done" ? ms(row.elapsed) : "";
    track.firstChild.style.setProperty("--from", row.sentAt ?? 0);
    track.firstChild.style.setProperty("--long", row.elapsed ?? 0);
    node.title = row.state === "done" ? `#${index + 1} · ${row.status} · ${ms(row.elapsed)} · ${number(row.bytes)} B` : row.error;
  }
  const groupButton = (key, countText, parts, only) => {
    const on = panel.only?.key === key;
    return el("button", { type: "button", class: "concurrent-group", "aria-pressed": String(on), onClick: () => { panel.only = on ? null : { key, ...only }; drawResults(); } }, parts, el("b", { text: countText }));
  };

  function drawResults(changed = null) {
    const { run } = panel;
    empty.hidden = !!run;
    shown.hidden = !run;
    if (!run) {
      empty.textContent = panel.preparing ? tr("보낼 준비를 하는 중…") : tr("보내면 상태 코드와 응답이 몇 가지로 나뉘는지 여기에 보여요. 보내기 전에 주소와 개수를 한 번 더 확인해요.");
      return;
    }
    if (drawnRun !== run) {
      drawnRun = run;
      nodes = [];
      order = [];
      rowsView.replaceChildren();
      changed = null;
    }
    for (const index of changed || run.rows.keys()) drawRow(Number(index));
    const over = OVER.includes(run.phase), { expect, mode } = run.options;
    const sum = summarize(run.rows, { loose: panel.loose, expect, over });
    // Two runs say something about each other only when they were asked to do the same.
    const same = panel.before?.options.mode === mode && panel.before.options.total === run.options.total && panel.before.options.concurrency === run.options.concurrency && panel.before.sent === sentKey(run);
    const before = over && same ? panel.before.summary : null;
    drawSentTo(run.sent);
    const span = Math.max(sum.took || 0, 1);
    rowsView.style.setProperty("--span", span);
    axisEnd.textContent = ms(span);
    drawVerdict(run, sum, over);
    const rate = sum.took ? sum.answered / sum.took * 1000 : null, stat = (name, value, last, title = "") => el("div", { title }, el("dt", { text: name }), el("dd", {}, value, last === undefined ? null : el("span", { class: "hint", text: tr`지난번 ${last}` })));
    stats.replaceChildren(...[
      mode === "race" ? stat(tr("보낸 시각 차이"), ms(run.oneWrite ? run.written : sum.spread), before ? ms(before.spread) : undefined, tr("처음 보낸 것과 마지막에 보낸 것의 차이예요. 이 컴퓨터를 떠난 시각이에요.")) : stat(tr("초당 응답"), rate === null ? "–" : number(rate, 1), before?.took ? number(before.answered / before.took * 1000, 1) : undefined),
      stat(tr("중앙값"), ms(sum.median), before ? ms(before.median) : undefined, tr("보낸 뒤 응답을 다 받을 때까지예요. 연결을 맺는 시간은 빼요.")),
      stat("95%", ms(sum.p95), before ? ms(before.p95) : undefined, tr("응답 100개 중 95개는 이 시간 안에 왔어요.")),
      stat(tr("가장 느린 것"), sum.slowest ? ms(sum.slowest.elapsed) : "–", before?.slowest ? ms(before.slowest.elapsed) : undefined),
    ]);
    note.textContent = [run.protocol, run.connections ? tr`연결 ${run.connections}개` : "",
      over && run.atMost ? tr`서버가 연결을 더 받지 않아서 동시에 ${run.atMost}개까지만 보냈어요` : "",
      over && Number.isInteger(run.droppedTo) ? tr`도중에 연결이 끊기고 새로 맺지 못해서 동시에 보내는 수가 ${run.droppedTo}개까지 줄었어요` : "",
      mode === "race" && over && run.oneWrite ? tr("한 번에 묶어서 보냈어요") : ""].filter(Boolean).join(" · ") + (mode === "race" && over && sum.sent ? (run.protocol ? ". " : "") + tr("서버에 도착한 시각은 여기서 알 수 없어요.") : "");
    const most = Math.max(1, ...sum.statuses.map((one) => one.count));
    const missing = [["lost", tr("응답 없음")], ["failed", tr("못 보냄")], ["unsent", tr("안 보냄")]].map(([state, label]) => ({ state, label, count: sum[state] })).filter((one) => one.count);
    statuses.replaceChildren(...sum.statuses.map(({ status: value, count: many }) => {
      const bar = el("i");
      bar.style.setProperty("--part", many / most);
      const node = groupButton("status " + value, tr`${many}개`, [el("span", { text: value }), el("span", { class: "concurrent-bar" }, bar)], { label: String(value), test: (row) => row.status === value });
      node.dataset.tone = tone({ state: "done", status: value });
      return node;
    }), ...missing.map(({ state, label, count: many }) => {
      const node = groupButton("state " + state, tr`${many}개`, [el("span", { text: label })], { label, test: (row) => row.state === state });
      node.dataset.tone = "lost";
      return node;
    }));
    bodyCount.textContent = sum.bodies.length ? tr`${sum.bodies.length}가지` : "";
    bodies.replaceChildren(...sum.bodies.slice(0, 50).map(({ key, status: value, count: many, rows, sample }) => {
      const { preview, binary } = run.samples[sample] || {}, inside = new Set(rows);
      const node = groupButton("body " + key, tr`${many}개`, [el("span", { text: value }), el("code", { text: binary || preview || tr("(빈 본문)") })], { label: tr`응답 묶음 ${many}개`, test: (row) => inside.has(row.index) });
      node.dataset.tone = tone({ state: "done", status: value });
      return node;
    }), ...(sum.bodies.length > 50 ? [el("p", { class: "hint", text: tr`${sum.bodies.length - 50}가지가 더 있어요.` })] : []));
    filter.hidden = !panel.only;
    if (panel.only) filter.replaceChildren(el("span", { text: panel.only.label }), icon("x"));
    filter.setAttribute("aria-label", tr("모두 보기"));
    filter.title = tr("모두 보기");
    for (const index of order) nodes[index].hidden = !!panel.only && !panel.only.test(run.rows[index]);
    mark();
  }

  function drawSentTo({ targets, environment: name }) {
    const [{ method: verb, origin, path, paths }] = targets, others = paths - 1 + targets.slice(1).reduce((sum, target) => sum + target.paths, 0);
    sentTo.replaceChildren(el("span", { class: "hint", text: tr("보낸 요청") }), el("span", { class: "method " + verb, text: verb }), el("code", { text: origin + path, title: origin + path }),
      ...(others ? [el("span", { class: "hint", text: tr`외 주소 ${others}개` })] : []), ...(name ? [el("span", { class: "pill", text: name })] : []));
  }
  function drawVerdict(run, sum, over) {
    const { expect, total: all } = run.options;
    const notSent = sum.unsent + sum.failed;
    let head = "", more = "", look = "";
    if (run.phase === "preparing") [head, more] = [tr("준비하는 중…"), run.waitsForToken ? tr("OAuth 2.0 토큰을 받고 있어요") : tr`값과 스크립트를 ${run.prepared || 0}/${all}개 준비했어요`];
    else if (!over) [head, more] = sum.sent ? [tr("보내는 중…"), tr`${sum.answered}/${all}개가 응답을 받았어요`] : [tr("연결하는 중…"), tr`연결 ${run.connections}개`];
    else if (run.phase === "failed") [head, more, look] = [sum.answered || sum.lost ? tr("끝까지 보내지 못했어요") : tr("보내지 못했어요"), run.error, "fail"];
    else if (sum.verdict) {
      const { result, count: many } = sum.verdict, rule = tr`${targetName(expect.target)} ${many}개 · ${opNames()[expect.op]} ${expect.count}개여야 해요`;
      [head, more, look] = result === "pass" ? [tr("통과"), rule, "pass"] : result === "fail" ? [tr("실패"), rule, "fail"]
        : [tr("아직 알 수 없어요"), [rule, sum.lost ? tr`응답을 받지 못한 요청이 ${sum.lost}개 있어요` : "", notSent ? tr`나가지 않은 요청이 ${notSent}개 있어요` : ""].filter(Boolean).join(" · "), "open"];
    } else if (run.phase === "done" && notSent === all) [head, more, look] = [tr("보내지 못했어요"), tr`나가지 않은 요청이 ${all}개 있어요`, "fail"];
    else [head, more] = [run.phase === "stopped" ? tr("멈췄어요") : tr("다 보냈어요"), tr`${sum.answered}/${all}개가 응답을 받았어요`];
    if (over && run.phase === "stopped" && sum.verdict) more += " · " + tr("중간에 멈췄어요");
    if (sum.scriptErrors) more += " · " + tr`스크립트 오류 ${sum.scriptErrors}개`;
    verdict.className = "concurrent-verdict " + look;
    // Said again only when it says something else: a screen reader reads each change.
    if (verdict.textContent !== head + more) verdict.replaceChildren(el("strong", { text: head }), el("span", { text: more }));
  }

  /* ---- One request of them ---- */

  const visible = () => order.filter((index) => !nodes[index].hidden);
  function mark() {
    const list = visible(), at = list.includes(panel.chosen) ? panel.chosen : list[0];
    for (const index of order) {
      nodes[index].tabIndex = index === at ? 0 : -1;
      nodes[index].setAttribute("aria-selected", String(index === panel.chosen));
    }
    detail.hidden = panel.chosen === null;
  }
  function choose(index) {
    panel.chosen = index;
    mark();
    nodes[index].scrollIntoView({ block: "nearest" });
    drawDetail();
  }
  rowsView.addEventListener("keydown", (event) => {
    const list = visible(), at = list.indexOf(Number(event.target.dataset?.index));
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1, PageDown: at + 10, PageUp: at - 10 }[event.key];
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(list[at]); return; }
    if (next === undefined || at < 0) return;
    event.preventDefault();
    const target = list[Math.max(0, Math.min(list.length - 1, next))];
    if (panel.chosen === null) { for (const index of order) nodes[index].tabIndex = index === target ? 0 : -1; } else choose(target);
    nodes[target].focus();
  });
  let asked = 0;
  function drawDetail() {
    const mine = ++asked, { run, chosen } = panel;
    if (chosen === null) return;
    action(async () => {
      const item = await api["concurrent-item"](run.id, chosen);
      if (mine !== asked || panel.run !== run) return;
      const { request, response } = item;
      const parts = [["body", tr("응답 본문")], ["headers", tr("응답 헤더")], ["request", tr("보낸 요청")], ["console", "Console"]];
      const content = panel.part === "request" ? sentRequest(request)
        : panel.part === "console" ? el("div", { class: "execution-logs" }, item.scriptError ? el("div", { class: "execution-log error", text: item.scriptError }) : null, (item.logs || []).map((line) => el("div", { class: "execution-log", text: line })),
          item.scriptError || item.logs?.length ? null : el("p", { class: "hint", text: tr("스크립트가 남긴 로그가 여기에 보여요.") }))
        : !response ? el("div", { class: "empty-response", text: item.error || (item.state === "sent" ? tr("응답을 기다리고 있어요…") : tr("보내지 않은 요청이에요.")) })
        : panel.part === "headers" ? headerList(response.headers) : bodyOf(response);
      detail.replaceChildren(
        el("div", { class: "concurrent-detail-head", "data-tone": tone(item) },
          statusLine({ tone: item.state === "done" ? (item.status >= 400 ? "error" : "ok") : "pending", result: item.status || nodes[chosen].children[2].textContent, details: [`#${chosen + 1}`, ...(response ? [ms(item.elapsed), `${number(item.bytes)} B`] : [])] }),
          el("div", { class: "subtabs" }, parts.map(([part, label]) => button(label, () => { panel.part = part; drawDetail(); }, { class: panel.part === part ? "active" : "", "aria-current": String(panel.part === part), "data-part": part }))),
          button("", () => { const last = panel.chosen; panel.chosen = null; mark(); nodes[last]?.focus(); }, { class: "icon-button", "data-lucide": "x", title: tr("닫기"), "aria-label": tr("닫기") })),
        ...(response?.bodyTruncated && panel.part === "body" ? [el("p", { class: "hint concurrent-cut", text: tr("본문이 커서 앞부분만 보여요.") })] : []), content);
    });
  }

  panel.draw = (changed = null) => {
    drawSetup();
    drawResults(changed);
    if (panel.run && panel.chosen !== null && changed?.includes(String(panel.chosen))) drawDetail();
  };
  panel.draw();
  // Sending turns off the field that had the keyboard, and the end takes the button to stop
  // away. Then it goes on to what matters next, unless somebody went somewhere else.
  function lead() {
    const { activeElement: at } = document;
    const free = at === document.body || setup.contains(at) || at.closest("dialog:not([open])"); // The question that just closed.
    if (!root.isConnected || document.querySelector("dialog[open]") || !free || !panel.run) return;
    (running() ? go : verdict).focus();
  }
  const enter = () => (running() ? go : atOnce.querySelector("input")).focus();
  return { root, language: language(), lead, enter, show(next) {
    now = next;
    placeText.textContent = next.place;
    title.textContent = tr`${next.request.name} 동시 요청`;
    method.textContent = next.request.method;
    method.className = "method " + next.request.method;
    url.textContent = url.title = next.request.url;
    environment.textContent = next.environmentName;
    drawSetup();
  } };
}

function bodyOf(response) {
  const binary = binaryType(response.headers, response.body);
  if (binary) return el("div", { class: "empty-response", text: tr`글자로 볼 수 없는 응답입니다. ${binary} · ${number(response.bytes)} B` });
  if (!response.body) return el("div", { class: "empty-response", text: tr("(빈 본문)") });
  try { return numberedLines(formatJson(response.body), true); } catch { return numberedLines(response.body, false); }
}
function sentRequest(request) {
  if (!request) return el("div", { class: "empty-response", text: tr("보내지 않은 요청이에요.") });
  return el("div", { class: "concurrent-sent" },
    el("p", {}, el("span", { class: "method " + request.method, text: request.method }), " ", el("code", { text: request.url })),
    headerList(request.headers),
    request.body ? el("pre", { class: "response-body", text: request.body + (request.bodyTruncated ? "\n…" : "") }) : null);
}
