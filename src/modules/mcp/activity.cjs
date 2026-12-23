"use strict";

const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { reversed } = require("../workspace/changes.cjs");

const LIMIT = 50;
const UNDO_LIMIT = 20;
const UNDO_BYTES = 64 * 1024 * 1024;

// What agents did lately, kept in memory only. `undo` is what a change wrote
// (changes.cjs), so the person can take it back.
function createActivity({ onChange = () => {}, now = () => Date.now() } = {}) {
  let entries = [];

  function trim() {
    entries = entries.slice(0, LIMIT);
    let kept = 0, bytes = 0;
    for (const entry of entries) {
      if (!entry.undo) continue;
      bytes += entry.undo.size;
      if (++kept > UNDO_LIMIT || bytes > UNDO_BYTES) entry.undo = null;
    }
  }
  function record({ client = "", tool, target = "", ok = true, error = "", approval = "", undo = null }) {
    const last = entries[0];
    // Reading ten requests in a row is one line, not ten.
    if (last && !undo && !last.undo && !last.undone && ok && last.ok && !approval && !last.approval &&
        last.tool === tool && last.target === target && last.client === client) {
      last.count += 1;
      last.at = now();
    } else {
      entries.unshift({ id: randomUUID(), at: now(), client, tool, target, ok, error, approval, count: 1, undo, undone: false });
    }
    trim();
    onChange();
  }
  const list = () => entries.map(({ undo, ...entry }) => ({ ...entry, canUndo: !!undo }));

  // The change that takes this one back.
  function undoing(id) {
    const entry = entries.find((item) => item.id === id);
    if (!entry?.undo) throw Error(tr("이 동작은 되돌릴 수 없어요."));
    return reversed(entry.undo);
  }
  function markUndone(id) {
    const entry = entries.find((item) => item.id === id);
    if (entry) Object.assign(entry, { undo: null, undone: true });
    onChange();
  }
  return { record, list, undoing, markUndone };
}

module.exports = { createActivity };
