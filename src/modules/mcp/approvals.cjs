"use strict";

const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");

// Many MCP clients give up on a call after 60 seconds, so answer before that.
const WAIT_MS = 50 * 1000;
// These lose or expose something for good, so they are asked about every time.
const ALWAYS_ASK = new Set(["delete", "commit", "secret", "script"]);
const KINDS = new Set([...ALWAYS_ASK, "request", "course", "environment", "collection", "mock", "openapi"]);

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
  async function question({ kind, title, lines = [], detail = "", client = "" }) {
    const id = randomUUID();
    const answer = await new Promise((resolve) => {
      const request = { id, kind, client, title, lines, detail, remember: !ALWAYS_ASK.has(kind), until: now() + waitMs };
      waiting = { id, kind, resolve, request, timer: setTimeout(() => settle("timeout"), waitMs) };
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
    // before them are not worth another wait.
    ask({ since = now(), ...request }) {
      if (!KINDS.has(request.kind)) throw Error("Unknown approval kind.");
      const run = line.then(() => {
        if (session.has(request.kind)) return "session";
        if (since < missedAt) throw failure("timeout");
        return question(request);
      });
      line = run.catch(() => {});
      return run;
    },
    answer(id, allowed, remember = false) {
      if (waiting?.id !== id) return false;
      if (allowed === true && remember === true && !ALWAYS_ASK.has(waiting.kind)) session.add(waiting.kind);
      settle(allowed === true ? "allowed" : "refused");
      return true;
    },
    current: () => waiting?.request || null,
    remembered: () => [...session],
    forget: () => session.clear(),
    close: () => settle("refused"),
  };
}

module.exports = { ALWAYS_ASK, WAIT_MS, createApprovals };
