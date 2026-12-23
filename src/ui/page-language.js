import { tr } from "../i18n.mjs";

// app.js imports this first, so the page has its language before anything is drawn.
// The browser demo has no setting: it writes <html lang> itself.
const api = window.client;
const root = document.documentElement;
let choice = api.language?.choice;
if (api.language) root.lang = api.language.current;

// index.html is written in Korean. Remember where its own texts are, before
// other scripts change some of them.
const labels = [];
function collect() {
  const korean = /[가-힣]/;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (korean.test(node.data))
      labels.push({ text: node.data.trim(), shown: node.data, get: () => node.data, set: (value) => (node.data = value) });
  }
  for (const node of document.body.querySelectorAll("[title], [placeholder], [aria-label]"))
    for (const name of ["title", "placeholder", "aria-label"]) {
      const text = node.getAttribute(name);
      if (text && korean.test(text))
        labels.push({ text, shown: text, get: () => node.getAttribute(name), set: (value) => node.setAttribute(name, value) });
    }
}
function translateLabels() {
  for (const label of labels) {
    if (label.get() !== label.shown) continue; // A script writes this one now.
    label.shown = tr(label.text);
    label.set(label.shown);
  }
}
collect();
translateLabels();

export const languageChoice = () => choice;

// Every screen redraws on this event. Reloading the page instead would lose
// unsaved edits.
export async function changeLanguage(next) {
  const state = await api["language-set"](next);
  choice = state.choice;
  if (state.current === root.lang) return;
  root.lang = state.current;
  translateLabels();
  window.dispatchEvent(new CustomEvent("free-rider:language"));
}
