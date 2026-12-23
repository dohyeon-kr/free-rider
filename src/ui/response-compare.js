// The Compare tab of a response: two answers to one request, side by side.
import { button, el, icon, select } from "./dom.js";
import { openMenu } from "./menu.js";
import { diffHeaders, lossy, pathLabel, ResponseDiff, sameBody } from "./response-diff.mjs";
import { binaryType } from "./response-text.mjs";
import { locale, tr } from "../i18n.mjs";

const PAGE = 300;

/* What to leave out is remembered per request on this computer. It holds names,
   never values, and stays out of the workspace file so older versions read it as before. */
const STORAGE = "free-rider.compare.";
const NOTHING = { volatile: false, all: false, paths: [], headers: [] };
const kept = new Map();
function leftOut(id) {
  if (!kept.has(id)) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE + id)); } catch {}
    kept.set(id, { ...NOTHING, ...saved });
  }
  return kept.get(id);
}
function leaveOut(id, change) {
  const next = { ...leftOut(id), ...change };
  kept.set(id, next);
  try { localStorage.setItem(STORAGE + id, JSON.stringify(next)); } catch {}
}

/* The comparison runs in a worker; where there is none it runs here. */
let worker = null, calls = new Map(), callId = 0;
function startWorker() {
  try {
    worker = new Worker(new URL("./response-diff-worker.mjs", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  worker.onmessage = ({ data: { id, value, error } }) => {
    const waiting = calls.get(id);
    calls.delete(id);
    if (error) waiting?.reject(Error(error));
    else waiting?.resolve(value);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    for (const { reject } of calls.values()) reject(Error(event.message || tr("응답을 비교하지 못했어요.")));
    calls.clear();
    worker = null;
  };
  return worker;
}
function compareBodies(left, right, options) {
  // The one before is not needed any more, and may still be busy with 10 MB.
  if (calls.size) {
    worker?.terminate();
    worker = null;
    for (const { reject } of calls.values()) reject(null);
    calls = new Map();
  }
  if (!worker && !startWorker()) {
    const diff = new ResponseDiff(left, right, options);
    return { summary: Promise.resolve(diff.summary), ask: async (call, ...args) => diff[call](...args) };
  }
  const mine = worker;
  const ask = (call, ...args) => new Promise((resolve, reject) => {
    if (mine !== worker) return reject(null);
    calls.set(++callId, { resolve, reject });
    mine.postMessage({ id: callId, call, args });
  });
  return { summary: ask("compare", left, right, options), ask };
}

const sideText = (side, sign) => side
  ? [side.before, side.changed ? el(sign, { text: side.changed }) : null, side.after].filter(Boolean)
  : [];
function diffLine({ type, depth, l, r, path }, ignore) {
  const cell = (side, sign) => {
    const node = el("span", { class: "compare-cell", role: "cell" }, sideText(side, sign));
    node.style.paddingLeft = `calc(${Math.min(depth, 24) * 2}ch + 24px)`;
    return node;
  };
  const line = el("div", { class: "compare-line " + type, role: "row" }, cell(l, "del"), cell(r, "ins"));
  if (path?.length && ignore && type !== "same" && type !== "skip")
    line.append(button(tr("빼기"), (event) => { leavingOut(event); ignore(path); }, {
      class: "compare-ignore", title: tr`${pathLabel(path)} 값은 비교하지 않기`,
    }));
  return line;
}

function bodyRows(diff, total, ignore) {
  const root = el("div", { class: "compare-rows", role: "table", "aria-label": tr("본문 비교") });
  const more = button("", () => next(), { class: "compare-more text-button" });
  let shown = 0;
  const draw = (items) => items.map((item) => {
    if (!item.gap) return diffLine(item, ignore);
    const { from, to } = item.gap;
    let at = from;
    const gap = button("", async () => {
      const lines = await diff.ask("lines", at, Math.min(to, at + PAGE)).catch(() => []);
      gap.before(...lines.map((line) => diffLine(line)));
      at += lines.length;
      if (at >= to || !lines.length) gap.remove();
      else label();
    }, { class: "compare-gap" });
    const label = () => (gap.textContent = tr`같은 줄 ${(to - at).toLocaleString(locale())}개`);
    label();
    return gap;
  });
  async function next() {
    more.disabled = true;
    const items = await diff.ask("page", shown, PAGE).catch(() => []);
    shown += items.length;
    more.before(...draw(items));
    more.disabled = false;
    more.hidden = shown >= total || !items.length;
    more.textContent = tr`${Math.min(PAGE, total - shown).toLocaleString(locale())}줄 더 보기`;
  }
  root.append(more);
  return next().then(() => root);
}

const heading = (title, count) => el("h3", { class: "compare-heading" }, title, count == null ? null : el("span", { text: String(count) }));

function headerRows(rows, all, ignore) {
  const shown = rows.filter(({ type }) => all || type !== "same");
  return el("div", { class: "compare-rows", role: "table", "aria-label": tr("헤더 비교") }, shown.map(({ name, l, r, type }) => {
    const side = (value) => value === null ? null : { before: name + ": ", changed: type === "same" || type === "skip" ? "" : value, after: type === "same" || type === "skip" ? value : "" };
    const line = diffLine({ type, depth: 0, l: side(l), r: side(r), path: null });
    if (type !== "same" && type !== "skip")
      line.append(button(tr("빼기"), (event) => { leavingOut(event); ignore(name); }, { class: "compare-ignore", title: tr`${name} 헤더는 비교하지 않기` }));
    return line;
  }));
}

const statusText = ({ status, cancelled }) => status || (cancelled ? tr("취소됨") : tr("실패"));
export function entryLabel(entry) {
  const day = entry.past ? new Date(entry.time).toLocaleDateString(locale(), { month: "short", day: "numeric" }) + " " : "";
  return [entry.environment, statusText(entry), day + new Date(entry.time).toLocaleTimeString(locale())].filter(Boolean).join(" · ");
}

// The key of the left-out value is gone with its row: go on with the row that took its place.
let focusAt = null;
const leavingOut = (event) => {
  // A click by keyboard. The pointer stays where it is by itself.
  if (event.detail === 0) focusAt = [...event.currentTarget.closest(".compare").querySelectorAll(".compare-ignore")].indexOf(event.currentTarget);
};
function focusNext(root) {
  if (focusAt === null || !root.isConnected) return;
  const buttons = root.querySelectorAll(".compare-ignore");
  const next = buttons[Math.min(focusAt, buttons.length - 1)] || root.closest(".compare").querySelector(".compare-options input");
  focusAt = null;
  if (document.activeElement === document.body) next?.focus();
}

// Says so when the two answers do not belong to the same request, or not to the one on the screen.
function aboutRequests(left, right, print) {
  const sides = [left, right], known = sides.every(({ sent }) => sent);
  const notes = [];
  if (!known) notes.push(tr("앱을 다시 켜기 전 응답은 그때와 지금의 요청이 같은지 알 수 없어요."));
  else if (left.sent.request !== right.sent.request) notes.push(tr("두 응답을 받은 요청이 서로 달라요."));
  if (right.sent && right.sent.request !== print) notes.push(tr("응답을 받은 뒤 요청을 고쳤어요. 지금 요청과 비교하려면 다시 보내세요."));
  if (!notes.length) return null;
  const urls = known && left.sent.request !== right.sent.request;
  return el("div", { class: "compare-about", role: "note" },
    urls ? el("div", { class: "compare-requests" }, sides.map(({ method, sent }) => el("code", { text: `${method} ${sent.url}` }))) : null,
    notes.map((text) => el("p", { class: "hint", text })));
}

// The last result, so coming back to the tab does not compare 10 MB again.
let last = null;

// `entries` are newest first. `choice` is { left, right }: keys of entries, or null for the
// usual pair, the current response against the one before it. `read` gives the response of an entry,
// and `print` stands for the request as it is now.
export function compareView({ id, entries, choice, environments, busy, print, read, choose, sendTo }) {
  const root = el("div", { class: "compare" });
  const usable = entries.filter((entry) => entry.past || entry.response !== null);
  const elsewhere = button(tr("다른 환경으로 보내서 비교"), (event) =>
    openMenu(tr("비교할 환경"), environments.map(({ id: environment, name }) => button(name, () => sendTo(environment))), event.currentTarget), {
    class: "compare-send", disabled: busy || !environments.length,
    title: environments.length ? tr("지금 요청을 다른 환경에도 보내고 두 응답을 비교해요") : tr("환경을 하나 더 만들면 쓸 수 있어요"),
  });
  // The one the response area shows. An answer fetched only to compare may be newer.
  const now = usable.find((entry) => !entry.apart) || usable[0];
  const right = usable.find((entry) => entry.key === choice.right) || now;
  const left = usable.find((entry) => entry.key === choice.left && entry !== right) || usable[usable.indexOf(right) + 1] || usable.find((entry) => entry !== right);
  if (!left) {
    root.append(el("div", { class: "empty-response compare-empty" },
      el("p", { text: usable.length ? tr("한 번 더 보내면 지난 응답과 비교해요.") : tr("요청을 두 번 보내면 응답을 비교해요.") }), elsewhere));
    return root;
  }
  const options = leftOut(id);
  const change = (next) => { leaveOut(id, next); choose({}); };
  const picker = (side, entry, other) => select(entry.key,
    usable.filter((item) => item !== other).map((item) => [item.key, (item === now ? tr("지금") + " · " : "") + entryLabel(item)]),
    // The current one stays "the current one": the next answer takes its place.
    (key) => choose({ [side]: side === "right" && key === now.key ? null : key }),
    { "aria-label": side === "left" ? tr("왼쪽 응답") : tr("오른쪽 응답") });
  const toggle = (name, label, title) => el("label", { title }, el("input", {
    type: "checkbox", checked: options[name], onChange: (event) => change({ [name]: event.target.checked }),
  }), label);
  const chip = (label, remove) => button("", (event) => { if (event.detail === 0) focusAt = 0; remove(); }, { class: "compare-chip", title: tr`${label} 다시 비교하기`, "aria-label": tr`${label} 다시 비교하기` });
  const chips = [
    ...options.paths.map((path) => [pathLabel(path), () => change({ paths: options.paths.filter((item) => item !== path) })]),
    ...options.headers.map((name) => [name, () => change({ headers: options.headers.filter((item) => item !== name) })]),
  ].map(([label, remove]) => {
    const node = chip(label, remove);
    node.append(el("span", { text: label }), icon("x"));
    return node;
  });
  root.append(
    el("div", { class: "compare-pickers" }, picker("left", left, right), picker("right", right, left)),
    el("div", { class: "compare-options" },
      toggle("volatile", tr("시각과 id 빼기"), tr("보낼 때마다 바뀌는 시각, id, 추적용 헤더를 비교에서 빼요")),
      toggle("all", tr("같은 줄도 보기"), tr("바뀌지 않은 줄까지 모두 보여요")),
      elsewhere),
  );
  const about = aboutRequests(left, right, print);
  if (about) root.append(about);
  if (chips.length) root.append(el("div", { class: "compare-chips" }, el("span", { text: tr("비교에서 뺀 값") }), chips));

  const signature = JSON.stringify([id, left.key, right.key, options, locale()]);
  if (last?.signature !== signature) {
    const result = el("div", { class: "compare-result" }, el("p", { class: "hint", text: tr("비교하는 중…") }));
    last = { signature, result };
    const mine = last;
    const fail = (error) => {
      if (error === null || last !== mine) return; // A newer comparison took over.
      last = null;
      result.replaceChildren(el("p", { class: "hint error", text: error.message }));
    };
    Promise.all([read(left), read(right)])
      .then(([one, two]) => compareInto(result, one, two, options, {
        path: (path) => change({ paths: [...options.paths, path] }),
        header: (name) => change({ headers: [...options.headers, name] }),
      })).then(() => focusNext(result)).catch(fail);
  }
  root.append(last.result);
  return root;
}

async function compareInto(root, left, right, options, ignore) {
  const headers = diffHeaders(left.headers, right.headers, options);
  const count = (rows, types) => rows.filter(({ type }) => types.includes(type)).length;
  const headerChanges = count(headers, ["change", "add", "remove"]);
  const sameStatus = left.status === right.status && !left.error === !right.error;
  const statusSide = (response) => ({ before: "", changed: sameStatus ? "" : String(statusText(response)), after: (sameStatus ? statusText(response) : "") + ` · ${response.elapsed || 0} ms · ${(response.bytes || 0).toLocaleString(locale())} B` });
  const parts = [
    heading(tr("상태")),
    el("div", { class: "compare-rows" },
      diffLine({ type: sameStatus ? "same" : "change", depth: 0, l: statusSide(left), r: statusSide(right) }),
      left.error || right.error ? diffLine({ type: "change", depth: 0, l: left.error ? { before: left.error, changed: "", after: "" } : null, r: right.error ? { before: right.error, changed: "", after: "" } : null }) : null),
  ];
  let bodyChanges = 0, skipped = count(headers, ["skip"]);
  let bodyPart = null, note = "", unknown = false;
  const [one, two] = [left, right].map((response) => String(response.body || ""));
  const same = sameBody(left, right);
  if (left.bodyTruncated || right.bodyTruncated) {
    // Which values differ cannot be seen, so neither whether they are ones to leave out.
    const leaving = options.volatile || options.paths.length > 0;
    if (same) note = tr("본문이 같아요.");
    else if (same === false && !leaving) {
      bodyChanges = 1;
      note = tr("본문이 달라요. 앱을 다시 켜기 전 응답은 512KB까지만 남아 있어서 바뀐 줄은 보여 줄 수 없어요.");
    } else {
      unknown = true;
      note = tr("앱을 다시 켜기 전 응답은 512KB까지만 남아 있어서 본문을 비교하지 못했어요.");
    }
  } else if (binaryType(left.headers, one) || binaryType(right.headers, two)) {
    unknown = same === null;
    bodyChanges = same === false ? 1 : 0;
    note = unknown ? tr("글자로 볼 수 없는 본문이고 원래 내용이 남아 있지 않아서 비교하지 못했어요.")
      : bodyChanges ? tr("글자로 볼 수 없는 본문이에요. 두 본문이 달라요.") : tr("글자로 볼 수 없는 본문이에요. 두 본문이 같아요.");
  } else if (one || two) {
    const diff = compareBodies(one, two, options);
    const summary = await diff.summary;
    bodyChanges = summary.changes;
    skipped += summary.skipped;
    // Some bytes could not be read as text, so equal lines may still come from different bytes.
    const doubtful = !bodyChanges && (lossy(left) || lossy(right)) && !same;
    if (doubtful && same === false && !summary.skipped) bodyChanges = 1;
    else unknown = doubtful;
    if (unknown) note = tr("글자로 읽지 못한 부분이 있어서 본문을 끝까지 비교하지 못했어요.");
    else if (doubtful) note = tr("보이는 글자는 같지만, 글자로 읽지 못한 부분이 달라요.");
    else if (summary.endings) note = tr`${summary.endings.toLocaleString(locale())}줄의 줄바꿈 문자(CRLF, LF)가 달라요.`;
    else if (!bodyChanges) note = tr("본문이 같아요.");
    if (summary.changes - (summary.endings ? 1 : 0) || options.all || summary.skipped) bodyPart = await bodyRows(diff, summary.total, ignore.path);
  } else note = tr("두 응답 모두 본문이 없어요.");
  const headerPart = headerChanges || options.all || count(headers, ["skip"]) ? headerRows(headers, options.all, ignore.header) : el("p", { class: "hint", text: tr("헤더가 같아요.") });
  // The body is what people look for first.
  parts.push(
    heading(tr("본문"), bodyChanges || null), note && (unknown || bodyChanges || !bodyPart) ? el("p", { class: "hint", text: note }) : null, bodyPart,
    heading(tr("헤더"), headerChanges || null), headerPart,
  );
  const changes = bodyChanges + headerChanges + (sameStatus ? 0 : 1);
  root.replaceChildren(
    el("p", { class: "compare-summary" + (changes || unknown ? "" : " same"), role: "status" },
      el("strong", { text: changes ? tr`바뀐 곳 ${changes.toLocaleString(locale())}개` : unknown ? tr("본문을 비교하지 못했어요") : tr("바뀐 곳이 없어요") }),
      changes && unknown ? el("span", { text: tr("본문은 비교하지 못했어요") }) : null,
      skipped ? el("span", { text: tr`비교에서 뺀 값 ${skipped.toLocaleString(locale())}개` }) : null),
    ...parts.filter(Boolean),
  );
}
