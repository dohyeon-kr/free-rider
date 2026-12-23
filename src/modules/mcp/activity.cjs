"use strict";

const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { normalize } = require("../../ui/model.js");

const LIMIT = 50;
const UNDO_LIMIT = 20;
const UNDO_BYTES = 64 * 1024 * 1024;

const canonical = (value) => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
// Saving in the app fills in defaults and may add an empty first Course. That
// is not a change somebody made.
function comparable(text) {
  if (text === undefined) return undefined;
  const col = normalize({ requests: [], ...JSON.parse(text) });
  if (!(col.rides || []).some((ride) => ride.steps?.length)) delete col.rides;
  for (const ride of col.rides || []) { ride.mockScenarioId ||= ""; ride.useMockProxy = ride.useMockProxy === true; }
  delete col.activeRideId;
  return JSON.stringify(canonical(col));
}

// What agents did lately, kept in memory only. A change also keeps the
// collections as they were, so the person can take it back.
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

  // `before` and `after` hold only the collections that changed.
  function snapshot(before, after) {
    const old = new Map((before.collections || []).map((item) => [item.id, JSON.stringify(item)]));
    const next = new Map((after.collections || []).map((item) => [item.id, JSON.stringify(item)]));
    const changes = [];
    for (const [index, { id }] of (before.collections || []).entries())
      if (old.get(id) !== next.get(id)) changes.push({ id, index, before: old.get(id), after: next.get(id) });
    for (const [id, text] of next) if (!old.has(id)) changes.push({ id, before: undefined, after: text });
    if (!changes.length) return null;
    return { changes, size: changes.reduce((sum, item) => sum + (item.before?.length || 0) + (item.after?.length || 0), 0) };
  }
  // Returns the workspace with that change taken back.
  function undone(id, state) {
    const entry = entries.find((item) => item.id === id);
    if (!entry?.undo) throw Error(tr("이 동작은 되돌릴 수 없어요."));
    const next = structuredClone(state);
    for (const change of entry.undo.changes) {
      const index = next.collections.findIndex((item) => item.id === change.id);
      const current = index < 0 ? undefined : JSON.stringify(next.collections[index]);
      if (current !== change.after && comparable(current) !== comparable(change.after))
        throw Error(tr("그 뒤에 같은 컬렉션이 또 바뀌었어요. 나중에 바뀐 것부터 되돌려요."));
      if (change.before === undefined) next.collections.splice(index, 1);
      else if (index < 0) next.collections.splice(change.index, 0, JSON.parse(change.before));
      else next.collections[index] = JSON.parse(change.before);
    }
    return next;
  }
  function markUndone(id) {
    const entry = entries.find((item) => item.id === id);
    if (entry) Object.assign(entry, { undo: null, undone: true });
    onChange();
  }
  return { record, list, snapshot, undone, markUndone };
}

module.exports = { createActivity };
