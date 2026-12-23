// What a finished save changes in memory. The page may have moved on while the file was
// written, so only what is really in the file counts as saved.

function replaceFields(target, source) {
  for (const name of Object.keys(target)) delete target[name];
  Object.assign(target, source);
}

// Puts the saved drafts into the collections, keeping the objects the views hold.
// `only` is { cid, id } for one request, { cid } for one collection, null for all.
export function commitSaved(state, snapshot, only = null) {
  for (const col of state.collections) {
    const saved = snapshot.collections.find(({ id }) => id === col.id);
    if (!saved) continue; // Added while saving: not in the file.
    const requests = new Map(saved.requests.map((request) => [request.id, request]));
    for (const request of col.requests) {
      if (only && (only.cid !== col.id || (only.id && only.id !== request.id))) continue;
      const next = requests.get(request.id);
      if (next) replaceFields(request, next);
    }
  }
}

// Turns `before` into `next`, but leaves alone what only changed in the meantime.
export function mergeChanged(col, before, next) {
  if (JSON.stringify(col) === JSON.stringify(before)) return replaceFields(col, next);
  const same = (name) => JSON.stringify(before[name]) === JSON.stringify(next[name]);
  for (const name of new Set([...Object.keys(before), ...Object.keys(next)])) {
    if (same(name)) continue;
    if (Object.hasOwn(next, name)) col[name] = next[name];
    else delete col[name];
  }
}

// The ids of collections that are not in the file as they are now.
export function unsavedCollections(collections, saved, form, hasDrafts) {
  return new Set(collections.filter((col) => hasDrafts(col) || saved.get(col.id) !== form(col)).map(({ id }) => id));
}
