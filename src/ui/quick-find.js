// Quick find (⌘K): one box that opens or runs anything in the app.
import { $, el, icon, input } from "./dom.js";
import { score, searchable } from "./search-text.mjs";
import { shortcutKeys } from "../shortcut-keys.mjs";
import { hashText } from "./text-hash.mjs";
import { tr } from "../i18n.mjs";

const SHOWN = 60, RECENT = 8;
const STORAGE = "free-rider.recent";
let recent = null;
// Only which things were opened, never their names: this is not encrypted, and the key
// of a folder is its path.
const mark = (key) => hashText(key).toString(36);
function recentMarks() {
  if (recent) return recent;
  try { recent = JSON.parse(localStorage.getItem(STORAGE)); } catch {}
  return (recent = Array.isArray(recent) ? recent.filter((item) => /^[0-9a-z]+$/.test(item)) : []);
}
export function rememberRecent(key) {
  const opened = mark(key);
  if (recentMarks()[0] === opened) return;
  recent = [opened, ...recent.filter((item) => item !== opened)].slice(0, 40);
  try { localStorage.setItem(STORAGE, JSON.stringify(recent)); } catch {}
}

let dialog = null, items = [], shown = [], at = 0, label = "";
// Whether the highlighted item was typed for or moved to, and not just the first one there.
let chosen = false;
export const quickFindOpen = () => !!dialog?.open;
export const closeQuickFind = () => dialog?.close();
export const runQuickFind = () => choose(true);

// Each item: { key, name, place, kind, words, method, icon, action, command, current, run, runNow }.
// `words` is what else it is found by, `command` the shortcut it shows, and `runNow` what
// ⌘Enter does instead of opening it: send the request, run the Ride.
export function openQuickFind(list, { placeholder = tr("요청, 환경, 코스, 메뉴 찾기"), recents = true } = {}) {
  dialog ||= build();
  if (dialog.open) return;
  items = list.map((item) => ({ ...item, mark: mark(item.key), fields: [item.name, `${item.words || ""} ${item.place || ""}`, item.kind].map(searchable) }));
  label = recents ? tr("최근에 연 것") : "";
  const field = $("quickFindInput");
  field.value = "";
  field.placeholder = placeholder;
  field.setAttribute("aria-label", placeholder);
  dialog.setAttribute("aria-label", placeholder);
  search("");
  dialog.showModal();
  field.focus();
}

function matching(query) {
  const order = new Map(recentMarks().map((item, index) => [item, index]));
  const lately = (item) => order.get(item.mark) ?? Infinity;
  if (!query.trim()) {
    if (!label) return items;
    // Not what is open already: that is the one place nobody wants to go.
    const before = items.filter((item) => lately(item) < Infinity && !item.current).sort((a, b) => lately(a) - lately(b)).slice(0, RECENT);
    return [...before.map((item) => ({ ...item, group: label })),
      ...items.filter((item) => item.action).map((item) => ({ ...item, group: tr("동작") }))];
  }
  return items.map((item) => ({ item, fit: score(query, item.fields) }))
    .filter(({ fit }) => fit > 0)
    // Between equally good matches, the one opened lately.
    .sort((a, b) => b.fit - a.fit || (lately(a.item) === lately(b.item) ? 0 : lately(a.item) - lately(b.item)))
    .map(({ item }) => item);
}

function search(query) {
  chosen = !!query.trim();
  shown = matching(query).slice(0, SHOWN);
  at = Math.max(0, label ? 0 : shown.findIndex((item) => item.current));
  let group = "";
  $("quickFindList").replaceChildren(...shown.flatMap((item, index) => {
    const title = item.group && item.group !== group ? el("div", { class: "quick-find-group", role: "presentation", text: (group = item.group) }) : null;
    return [title, option(item, index)].filter(Boolean);
  }));
  $("quickFindEmpty").hidden = shown.length > 0;
  highlight();
}
function option(item, index) {
  const keys = item.command ? shortcutKeys(item.command, { number: item.number })[0] : "";
  return el("div", {
    id: "quickFind-" + index, class: "quick-find-item", role: "option",
    onMousemove: () => { if (at !== index) { at = index; highlight(false); } },
    onClick: (event) => { at = index; chosen = true; choose(event.metaKey || event.ctrlKey); },
  },
  item.method ? el("span", { class: "method " + item.method, text: item.method }) : icon(item.icon || "chevron-right"),
  el("span", { class: "quick-find-name", text: item.name }),
  el("span", { class: "quick-find-place", text: item.place || "" }),
  item.current ? el("span", { class: "quick-find-kind", text: tr("지금") }) : null,
  keys ? el("kbd", { text: keys }) : el("span", { class: "quick-find-kind", text: item.kind || "" }));
}
function highlight(scroll = true) {
  for (const node of $("quickFindList").querySelectorAll("[role=option]"))
    node.setAttribute("aria-selected", String(node.id === "quickFind-" + at));
  const node = $("quickFind-" + at), field = $("quickFindInput");
  if (node) field.setAttribute("aria-activedescendant", node.id);
  else field.removeAttribute("aria-activedescendant");
  if (scroll && at === 0) $("quickFindList").scrollTop = 0; // With the group title above it.
  else if (scroll) node?.scrollIntoView({ block: "nearest" });
  const now = chosen && shown[at]?.runNow;
  $("quickFindNow").hidden = !now;
  $("quickFindNow").textContent = now ? `${shortcutKeys("send-request")[0]} ${now.label}` : "";
}
function choose(now) {
  const item = shown[at];
  if (!item) return;
  dialog.close();
  // ⌘K and ⌘Enter at once would send whatever request was open before.
  if (now && chosen && item.runNow) item.runNow.run();
  else item.run();
}

function build() {
  const field = input("", search, {
    id: "quickFindInput", role: "combobox", autocomplete: "off", spellcheck: false,
    "aria-controls": "quickFindList", "aria-expanded": "true", "aria-autocomplete": "list",
    onKeydown: (event) => {
      // Enter and the arrows belong to the Korean input method until the letter is finished.
      if (event.isComposing || event.keyCode === 229) return;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key]
        || (event.key === "Tab" ? (event.shiftKey ? -1 : 1) : 0);
      if (step && shown.length) {
        event.preventDefault();
        const next = at + step;
        // One step past the end starts over; a page stops at the end.
        chosen = true;
        at = Math.abs(step) === 1 ? (next + shown.length) % shown.length : Math.max(0, Math.min(shown.length - 1, next));
        highlight();
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        choose(event.metaKey || event.ctrlKey);
      }
    },
  });
  const node = el("dialog", { id: "quickFind", class: "quick-find", onClick: (event) => { if (event.target === node) node.close(); } },
    el("div", { class: "quick-find-box" }, icon("search"), field),
    el("div", { id: "quickFindList", class: "quick-find-list", role: "listbox" }),
    el("p", { id: "quickFindEmpty", class: "quick-find-empty", role: "status", hidden: true }),
    el("div", { class: "quick-find-help", "aria-hidden": "true" },
      el("span", { text: "↑↓" }), el("span", { "data-help": "open" }), el("span", { id: "quickFindNow", hidden: true })));
  document.body.append(node);
  // Nothing of the last search stays behind, in case the names or the language change.
  // The event comes with the next frame: it may be open again by then.
  const clear = () => {
    if (node.open) return;
    items = shown = [];
    $("quickFindList").replaceChildren();
    $("quickFindNow").textContent = "";
    field.value = field.placeholder = "";
    for (const labelled of [node, field]) labelled.removeAttribute("aria-label");
  };
  node.addEventListener("close", clear);
  const words = () => {
    $("quickFindEmpty").textContent = tr("찾은 것이 없어요. 이름이나 주소의 일부로 찾아보세요.");
    node.querySelector("[data-help]").textContent = "Enter " + tr("열기");
    $("quickFindList").setAttribute("aria-label", tr("찾은 것"));
  };
  words();
  window.addEventListener("free-rider:language", () => { clear(); words(); });
  return node;
}
