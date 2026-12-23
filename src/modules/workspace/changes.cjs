"use strict";

const { normalize } = require("../../ui/model.js");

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
const same = (a, b) => a === b || comparable(a) === comparable(b);

// What AI tools and "Undo" write: only the collections that changed, each with
// how it was, and which environment is chosen. The rest of the file is not theirs.
function changesOf(before, after) {
  const old = new Map((before.collections || []).map((item) => [item.id, JSON.stringify(item)]));
  const next = new Map((after.collections || []).map((item) => [item.id, JSON.stringify(item)]));
  const collections = [];
  for (const [index, { id }] of (before.collections || []).entries())
    if (old.get(id) !== next.get(id)) collections.push({ id, index, before: old.get(id), after: next.get(id) });
  for (const [index, { id }] of (after.collections || []).entries())
    if (!old.has(id)) collections.push({ id, index, before: undefined, after: next.get(id) });
  const was = before.selectedEnvironments || {}, now = after.selectedEnvironments || {};
  const environments = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((id) => was[id] !== now[id])
    .map((id) => ({ id, before: was[id], after: now[id] }));
  if (!collections.length && !environments.length) return null;
  return { collections, environments,
    size: collections.reduce((sum, item) => sum + (item.before?.length || 0) + (item.after?.length || 0), 0) };
}
const reversed = ({ collections, environments, size }) => ({
  size,
  collections: collections.map((item) => ({ ...item, before: item.after, after: item.before })),
  environments: environments.map((item) => ({ ...item, before: item.after, after: item.before })),
});

// Changes the workspace in place. Throws before touching it when one of those
// collections is no longer what the change started from.
function applyChanges(value, { collections, environments }) {
  value.collections ||= [];
  const at = (id) => value.collections.findIndex((item) => item.id === id);
  for (const { id, before } of collections) {
    const index = at(id);
    if (!same(index < 0 ? undefined : JSON.stringify(value.collections[index]), before))
      throw Object.assign(Error("The collection changed in the meantime."), { changedMeanwhile: true });
  }
  for (const { id, index, after } of collections) {
    const place = at(id);
    if (after === undefined) value.collections.splice(place, 1);
    else if (place < 0) value.collections.splice(index, 0, JSON.parse(after));
    else value.collections[place] = JSON.parse(after);
  }
  for (const { id, after } of environments) {
    value.selectedEnvironments = { ...value.selectedEnvironments };
    if (after === undefined) delete value.selectedEnvironments[id];
    else value.selectedEnvironments[id] = after;
  }
  const exists = (id) => at(id) >= 0;
  if (Array.isArray(value.tabs)) value.tabs = value.tabs.filter((tab) => exists(tab.cid));
  if (value.activeCollection && !exists(value.activeCollection)) value.activeCollection = value.collections[0]?.id || null;
  return value;
}

module.exports = { applyChanges, changesOf, reversed };
