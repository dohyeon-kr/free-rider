"use strict";

const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");

// Many MCP clients give up on a call after 60 seconds, so answer before that.
const WAIT_MS = 50 * 1000;
// These lose or expose something for good, so they are asked about every time.
// "moved" is a request of the person's own to an address AI tools brought in.
// "concurrent" sends one request many times at once.
const ALWAYS_ASK = new Set(["delete", "commit", "address", "script", "moved", "login", "concurrent"]);
const KINDS = new Set([...ALWAYS_ASK, "request", "course", "environment", "collection", "mock", "openapi"]);
const MAX_LINES = 14, MAX_LINE = 400, MAX_DETAIL = 40000;

// Names come from an AI tool as well. One line, no invisible or direction
// characters, and never so long that it pushes the rest out of sight.
const clean = (value) => String(value ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
function short(value, limit = 60) {
  const text = [...clean(value)];
  return text.length > limit ? text.slice(0, limit - 1).join("") + "…" : text.join("");
}
// A longer text, such as a script, keeps its lines.
function longText(value, limit = 4000) {
  const text = String(value ?? "").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, (char) => char === "\r" ? "" : "\ufffd");
  return text.length > limit ? text.slice(0, limit) + "\n" + tr`… 뒤에 ${text.length - limit}자가 더 있어요.` : text;
}

// Asks the person at the app before an agent does something risky.
function createApprovals({ show, waitMs = WAIT_MS, now = () => Date.now() }) {
  const session = new Set();
  let waiting = null;
  let line = Promise.resolve();
  let missedAt = 0;

  const failure = (answer) => Object.assign(Error(answer === "refused"
    ? "The user refused this in Free Rider. Do not try it again or work around it; ask the user what they want instead."
    : "This needs the user's approval in the Free Rider app, and nobody answered in time, so nothing was changed. Tell the user: " + tr("앱에서 허용이 필요해요") + ". Try again once they are ready."),
  { approval: answer });
  function settle(answer) {
    if (!waiting) return;
    const { resolve, timer } = waiting;
    clearTimeout(timer);
    waiting = null;
    if (answer === "timeout") missedAt = now();
    resolve(answer);
    try { show(null); } catch {} // The window may be gone by now.
  }
  async function question({ kind, kinds, title, address = "", lines = [], detail = "", client = "" }) {
    const id = randomUUID();
    const answer = await new Promise((resolve) => {
      const request = {
        id, kind, client: short(client, 40), title: short(title, 160), address: String(address).slice(0, 300),
        lines: lines.slice(0, MAX_LINES).map((item) => short(item, MAX_LINE)), detail: longText(detail, MAX_DETAIL),
        remember: !kinds.some((item) => ALWAYS_ASK.has(item)), until: now() + waitMs,
      };
      waiting = { id, kinds, resolve, request, timer: setTimeout(() => settle("timeout"), waitMs) };
      try {
        show(request);
      } catch {
        settle("timeout");
      }
    });
    if (answer === "allowed") return "allowed";
    throw failure(answer);
  }
  return {
    // Resolves to how it was allowed; throws when it was not. `since` is when the
    // agent called: calls that were already waiting when nobody answered the one
    // before them are not worth another wait. `also`: what else the same answer
    // allows, for a change that is of more than one kind.
    ask({ since = now(), also = [], ...request }) {
      const kinds = [...new Set([request.kind, ...also])];
      if (kinds.some((kind) => !KINDS.has(kind))) throw Error("Unknown approval kind.");
      const run = line.then(() => {
        if (kinds.every((kind) => session.has(kind))) return "session";
        if (since < missedAt) throw failure("timeout");
        return question({ ...request, kinds });
      });
      line = run.catch(() => {});
      return run;
    },
    answer(id, allowed, remember = false) {
      if (waiting?.id !== id) return false;
      if (allowed === true && remember === true && waiting.request.remember)
        for (const kind of waiting.kinds) session.add(kind);
      settle(allowed === true ? "allowed" : "refused");
      return true;
    },
    current: () => waiting?.request || null,
    remembered: () => [...session],
    forget: () => session.clear(),
    close: () => settle("refused"),
  };
}

module.exports = { ALWAYS_ASK, WAIT_MS, createApprovals, longText, short };
