// "Find in response": a small bar over whatever the response area shows.
import { button, el, input } from "./dom.js";
import { withKeys } from "../shortcut-keys.mjs";
import { locale, tr } from "../i18n.mjs";

const MOST = 10_000;
let open = false, query = "", current = 0;
let search = null; // What is on the screen now: { root, blocks, matches }.

const AREAS = ".response-body, .header-list, .execution-logs, .response-schema, .compare-result, .response-history";
const supported = () => typeof Highlight === "function" && !!globalThis.CSS?.highlights;
function clearMarks() {
  if (!supported()) return;
  CSS.highlights.delete("find");
  CSS.highlights.delete("find-current");
}

// Every direct child of the area is searched as one text. A long body is laid out in
// blocks, and only the ones near the screen get marks.
function lookIn(root) {
  const blocks = [];
  const found = [];
  const wanted = query && new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  if (root && wanted) for (const node of root.children) {
    const text = node.textContent;
    const block = { node, from: found.length, to: found.length };
    for (const match of text.matchAll(wanted)) {
      if (found.length >= MOST) break;
      found.push({ block, at: match.index, length: match[0].length });
    }
    block.to = found.length;
    if (block.to > block.from) blocks.push(block);
    if (found.length >= MOST) break;
  }
  return { root, blocks, found };
}
// One walk over the block for all of its matches, which are in order.
function rangesIn(node, matches) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const ranges = [];
  let passed = 0, text = walker.nextNode();
  const place = (at) => {
    while (text && at > passed + text.length) { passed += text.length; text = walker.nextNode(); }
    return text && [text, at - passed];
  };
  for (const { at, length } of matches) {
    // "+ 1": a match starts in the text that holds its first letter, not at the end of the one before.
    const start = place(at + 1);
    if (!start) break;
    const range = document.createRange();
    range.setStart(start[0], start[1] - 1);
    const end = place(at + length);
    if (!end) break;
    range.setEnd(...end);
    ranges.push(range);
  }
  return ranges;
}
const currentRange = () => search.found[current] && rangesIn(search.found[current].block.node, [search.found[current]])[0];
function mark() {
  if (!search || !supported()) return;
  const { root, blocks, found } = search;
  const box = root?.getBoundingClientRect();
  const near = blocks.filter(({ node }) => {
    const { top, bottom } = node.getBoundingClientRect();
    return bottom > box.top - 200 && top < box.bottom + 200;
  });
  const ranges = near.flatMap(({ node, from, to }) => rangesIn(node, found.slice(from, to)));
  CSS.highlights.set("find", new Highlight(...ranges));
  const now = currentRange();
  if (now) {
    const highlight = new Highlight(now);
    highlight.priority = 1;
    CSS.highlights.set("find-current", highlight);
  } else CSS.highlights.delete("find-current");
}
let waiting = 0;
const markSoon = () => {
  cancelAnimationFrame(waiting);
  waiting = requestAnimationFrame(mark);
};

function show(bar, { scroll = true } = {}) {
  const { found } = search;
  if (current >= found.length) current = 0;
  bar.querySelector(".find-count").textContent = !query ? ""
    : found.length ? `${(current + 1).toLocaleString(locale())} / ${found.length.toLocaleString(locale())}${found.length >= MOST ? "+" : ""}`
      : tr("없어요");
  bar.classList.toggle("none", !!query && !found.length);
  const place = scroll && currentRange()?.getBoundingClientRect();
  if (place) {
    const { root } = search, box = root.getBoundingClientRect();
    if (place.top < box.top + 8 || place.bottom > box.bottom - 24) root.scrollTop += place.top - box.top - box.height / 3;
  }
  markSoon();
}

export const isFinding = () => open;
export function openFind() {
  open = true;
  const chosen = String(getSelection() || "");
  if (chosen && chosen.length < 200 && !chosen.includes("\n") && getSelection().anchorNode?.parentElement?.closest(".response-pane")) query = chosen;
}
export function closeFind() {
  open = false;
  search = null;
  clearMarks();
}
export function findStep(step) {
  const bar = document.querySelector(".response-find");
  if (!bar || !search?.found.length) return;
  current = (current + step + search.found.length) % search.found.length;
  show(bar);
}

// Called while the response area is drawn. `pane` is not on the page yet.
export function findBar(pane, onClose) {
  clearMarks();
  search = null;
  if (!open) return null;
  let delay = 0;
  const run = (options) => {
    if (!bar.isConnected) return;
    search = lookIn(pane.querySelector(AREAS));
    show(bar, options);
  };
  const field = input(query, (value) => {
    query = value;
    current = 0;
    clearTimeout(delay);
    // A short pause keeps typing smooth beside a 10 MB body.
    delay = setTimeout(run, (search?.root?.textContent.length || 0) > 500_000 ? 200 : 0);
  }, {
    id: "responseFind", placeholder: tr("응답에서 찾기"), "aria-label": tr("응답에서 찾기"), spellcheck: false,
    onKeydown: (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); findStep(event.shiftKey ? -1 : 1); }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    },
  });
  const bar = el("div", { class: "response-find", role: "search" }, field,
    el("span", { class: "find-count", role: "status" }),
    button("", () => findStep(-1), { class: "icon-button", "data-lucide": "arrow-up", title: withKeys(tr("이전 찾기"), "find-previous"), "aria-label": tr("이전 찾기") }),
    button("", () => findStep(1), { class: "icon-button", "data-lucide": "arrow-down", title: withKeys(tr("다음 찾기"), "find-next"), "aria-label": tr("다음 찾기") }),
    button("", onClose, { class: "icon-button", "data-lucide": "x", title: tr("찾기 닫기"), "aria-label": tr("찾기 닫기") }));
  // Scrolling draws more lines, a comparison arrives later: both need their marks.
  pane.addEventListener("scroll", markSoon, true);
  queueMicrotask(() => {
    run({ scroll: !!query });
    const area = pane.querySelector(AREAS);
    if (area) new MutationObserver((records) => {
      if (records.some(({ target }) => target === area || target.classList?.contains("compare-rows"))) run({ scroll: false });
      else markSoon();
    }).observe(area, { childList: true, subtree: true });
  });
  return bar;
}
