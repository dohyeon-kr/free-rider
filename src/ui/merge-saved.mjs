// Puts together what an AI tool saved and what the person has on screen.
//
// Three versions are compared: `base`, the saved one both started from, `mine`,
// the one on screen, and `theirs`, the one in the file now. What only one side
// changed is taken from that side. Where both changed the same field, the person
// wins. Objects are changed in place, because views and open edits hold them.

const json = (value) => JSON.stringify(value);
const same = (a, b) => a === b || json(a) === json(b);
const plain = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const copy = (value) => value === undefined ? undefined : structuredClone(value);

// What makes an item of a list the same one after it was edited.
function names(item) {
  if (!plain(item)) return json(item);
  if (item.id !== undefined) return "id " + item.id;
  if (item.key !== undefined) return "key " + item.key;
  if (item.method !== undefined && item.path !== undefined) return "rule " + json([item.method, item.path, item.scenarioId || "", item.when || {}]);
  if (item.path !== undefined) return "path " + item.path;
  return json(item);
}
// Two headers may have the same name; then the content tells them apart.
function namer(...lists) {
  const twice = (list) => new Set(list.map(names)).size !== list.length;
  return lists.some(twice) ? json : names;
}

function mergeList(mine, base, theirs) {
  const name = namer(mine, base, theirs);
  const index = (list) => new Map(list.map((item) => [name(item), item]));
  const old = index(base), next = index(theirs), now = index(mine);
  const moved = !same(mine.map(name).filter((id) => old.has(id)), base.map(name).filter((id) => now.has(id)));
  const kept = new Map();
  for (const [id, item] of now) {
    const from = old.get(id), to = next.get(id);
    if (to !== undefined) kept.set(id, from === undefined ? item : merged(item, from, to));
    else if (from === undefined || !same(item, from)) kept.set(id, item); // New, or edited and deleted there.
  }
  for (const [id, item] of next)
    if (!now.has(id) && !old.has(id)) kept.set(id, copy(item)); // Otherwise the person deleted it.
  const order = moved ? [...now.keys(), ...next.keys()] : [...next.keys(), ...now.keys()];
  const result = [...new Set(order)].filter((id) => kept.has(id)).map((id) => kept.get(id));
  // Something of the person's own stays where it was put, not at the end.
  if (!moved) {
    const own = [...now.keys()].filter((id) => !next.has(id) && kept.has(id));
    for (const id of own) {
      const before = [...now.keys()][[...now.keys()].indexOf(id) - 1];
      const item = kept.get(id);
      result.splice(result.indexOf(item), 1);
      const at = before === undefined ? 0 : result.indexOf(kept.get(before)) + 1;
      result.splice(before !== undefined && !kept.has(before) ? result.length : at, 0, item);
    }
  }
  mine.splice(0, mine.length, ...result);
  return mine;
}
export function mergeObject(mine, base, theirs) {
  for (const field of new Set([...Object.keys(theirs), ...Object.keys(base)])) {
    if (same(base[field], theirs[field])) continue;
    const value = merged(mine[field], base[field], theirs[field]);
    if (value === undefined) delete mine[field];
    else mine[field] = value;
  }
  return mine;
}
function merged(mine, base, theirs) {
  if (same(base, theirs)) return mine;
  if (Array.isArray(mine) && Array.isArray(theirs)) return mergeList(mine, Array.isArray(base) ? base : [], theirs);
  if (plain(mine) && plain(theirs)) return mergeObject(mine, plain(base) ? base : {}, theirs);
  return same(mine, base) ? copy(theirs) : mine;
}
// Same content and the same order of fields, so that it counts as saved.
function replace(target, source) {
  if (Array.isArray(target) && Array.isArray(source)) {
    const name = namer(target, source), old = new Map(target.map((item) => [name(item), item]));
    target.splice(0, target.length, ...source.map((item) => {
      const kept = old.get(name(item));
      return plain(kept) && plain(item) ? replace(kept, item) : copy(item);
    }));
    return target;
  }
  const next = Object.fromEntries(Object.entries(source).map(([field, value]) => {
    const kept = target[field];
    return [field, (Array.isArray(kept) && Array.isArray(value)) || (plain(kept) && plain(value)) ? replace(kept, value) : copy(value)];
  }));
  for (const field of Object.keys(target)) delete target[field];
  return Object.assign(target, next);
}

// state, drafts: what is on screen. base: Map of collection id -> as last saved.
// theirs: the collections in the file. Returns what changed on screen.
export function mergeSaved({ state, drafts, base, theirs }) {
  const changed = { collections: new Set(), requests: new Set(), removed: new Set(), added: new Set() };
  const next = new Map(theirs.map((col) => [col.id, col]));
  const draftOf = (col, request) => drafts.peek(col.id, request.id);
  const edited = (col) => !same(col, base.get(col.id)) || col.requests.some((request) => drafts.changed(col.id, request));

  for (const col of state.collections) {
    const from = base.get(col.id), to = next.get(col.id);
    if (!to || !from || same(from, to)) continue;
    changed.collections.add(col.id);
    const old = new Map(from.requests.map((request) => [request.id, request]));
    for (const request of to.requests) {
      const before = old.get(request.id), draft = draftOf(col, request);
      if (before && same(before, request)) continue;
      changed.requests.add(json([col.id, request.id]));
      // An open edit is a copy of the saved request. It takes the same changes.
      if (draft && before) {
        if (same(draft, before)) replace(draft, request);
        else mergeObject(draft, before, request);
      }
    }
    // A request deleted by an AI tool stays while the person is editing it.
    const rescued = col.requests.filter((request) => old.has(request.id) && !to.requests.some(({ id }) => id === request.id) && drafts.changed(col.id, request));
    if (same(col, from) && !rescued.length) replace(col, to);
    else {
      const places = new Map(rescued.map((request) => [request.id, col.requests.indexOf(request)]));
      mergeObject(col, from, to);
      for (const request of rescued)
        if (!col.requests.includes(request)) col.requests.splice(places.get(request.id), 0, request);
    }
    for (const { id } of from.requests)
      if (!col.requests.some((request) => request.id === id)) drafts.discard(col.id, id);
  }

  const kept = state.collections.filter((col) => next.has(col.id) || !base.has(col.id) || edited(col));
  for (const col of state.collections) if (!kept.includes(col)) changed.removed.add(col.id);
  const known = new Set(state.collections.map(({ id }) => id));
  for (const [index, col] of theirs.entries()) {
    if (known.has(col.id) || base.has(col.id)) continue; // Not there on purpose: the person deleted it.
    changed.added.add(col.id);
    kept.splice(Math.min(index, kept.length), 0, copy(col));
  }
  state.collections.splice(0, state.collections.length, ...kept);
  changed.any = [changed.collections, changed.removed, changed.added].some((set) => set.size > 0);
  return changed;
}
