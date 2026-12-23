// Pieces of the response pane that only draw what they are given.
import { el } from "./dom.js";
import { textBlocks } from "./response-text.mjs";

const REASONS = {
  200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 206: "Partial Content",
  301: "Moved Permanently", 302: "Found", 303: "See Other", 304: "Not Modified", 307: "Temporary Redirect", 308: "Permanent Redirect",
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict",
  413: "Content Too Large", 415: "Unsupported Media Type", 422: "Unprocessable Content", 429: "Too Many Requests",
  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
};

// The result comes first and large: "200 OK  124 ms  1,024 B".
export function statusLine({ tone = "", result, details = [] }) {
  return el("span", { class: ("metrics " + tone).trim() },
    result ? el("b", {}, String(result), REASONS[result] ? el("span", { class: "reason", text: " " + REASONS[result] }) : null) : null,
    details.map((text) => el("span", { text })),
  );
}

export function headerList(headers) {
  return el("dl", { class: "header-list" },
    Object.entries(headers || {}).flatMap(([name, value]) => [el("dt", { text: name }), el("dd", { text: String(value) })]));
}

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
function colored(line) {
  const parts = [];
  let from = 0;
  for (const match of line.matchAll(TOKEN)) {
    const [all, string, colon, literal] = match;
    if (match.index > from) parts.push(line.slice(from, match.index));
    parts.push(el("span", {
      class: string ? (colon ? "t-key" : "t-string") : literal ? "t-literal" : "t-number",
      text: string || all,
    }));
    if (colon) parts.push(colon);
    from = match.index + all.length;
  }
  parts.push(line.slice(from));
  return parts;
}

const LONGEST_COLORED = 20_000;
// Every line keeps its own line break, so selected text is copied as it arrived.
function paint(block, json) {
  let number = Number(block.dataset.from);
  const plain = block.firstChild, selection = getSelection();
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  block.replaceChildren(...plain.data.match(/[^\n]*\n|[^\n]+/g).map((line) =>
    el("span", { class: "line", "data-number": number++ }, json && line.length < LONGEST_COLORED ? colored(line) : line)));
  if (anchorNode !== plain && focusNode !== plain) return;
  // A selection that starts or ends here would lose its place with the plain text.
  const place = (node, offset) => {
    if (node !== plain) return [node, offset];
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (texts.nextNode() && offset > texts.currentNode.length) offset -= texts.currentNode.length;
    return [texts.currentNode, offset];
  };
  selection.setBaseAndExtent(...place(anchorNode, anchorOffset), ...place(focusNode, focusOffset));
}

// A line number and colors take several elements per line. Each block starts as plain text
// and gets them shortly before it is seen, so a long body costs what fits on the screen.
export function numberedLines(text, json) {
  const view = el("pre", { class: "response-body numbered" });
  if (!text) return view;
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      paint(target, json);
    }
  }, { root: view, rootMargin: "800px 0px" });
  let count = 0;
  // Small blocks draw sooner; megabytes of text would make too many of them.
  for (const { text: part, lines } of textBlocks(text, text.length > 1_000_000 ? 400 : 100)) {
    const block = el("span", { class: "response-block", "data-from": count + 1, text: part });
    block.style.containIntrinsicSize = "auto " + (lines * 1.7).toFixed(1) + "em";
    if (count) observer.observe(block);
    else paint(block, json); // The first lines never show without their numbers.
    view.append(block);
    count += lines;
  }
  view.style.setProperty("--digits", String(count).length);
  return view;
}
