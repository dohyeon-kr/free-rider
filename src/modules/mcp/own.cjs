"use strict";

const { normalize, rowList } = require("../../ui/model.js");
const { ruleContent } = require("./history-tools.cjs");

// What AI tools made themselves since the app started. Changing their own work
// needs no permission.
//
// An id alone does not say whose something is: two collections from one spec, or a
// copied collection, have the same ids in them. And what an AI tool made is the
// person's once they changed it. So a mark is for one item of one collection, and
// holds what the item was when an AI tool last saved it.

const isEmpty = (value) => value === undefined || value === null || value === "" || (typeof value === "object" && !Object.keys(value).length);
// The app fills in defaults when it saves, so what is empty does not count.
const plain = (value) => Array.isArray(value) ? value.map(plain)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, plain(value[key])]).filter(([, item]) => !isEmpty(item))) : value;
const list = (value) => rowList(value).filter(Boolean).map((row) => ({ ...row, value: String(row.value ?? ""), enabled: row.enabled !== false }));
const settings = ({ headers, vars, authConfig }, type) => ({ headers: list(headers), vars: list(vars), authConfig: authConfig || { type } });
const CONTENT = {
  collection: (col) => ({ title: col.title, description: col.description, ...settings(col, "none") }),
  folder: (folder) => settings(folder, "inherit"),
  request(saved) {
    const [request] = normalize({ id: "-", environments: [{ id: "-" }], requests: [structuredClone(saved)] }).requests;
    for (const kind of ["query", "headers", "vars", "form"]) if (request[kind]) request[kind] = list(request[kind]);
    return request;
  },
  environment: ({ name, values, disabled, file }) => ({ name, values, disabled: [...(disabled || [])].sort(), file }),
  course: ({ name, steps, stopOnFailure, mockScenarioId, useMockProxy }) => ({ name, steps: (steps || []).map((step) => step.requestId ?? step),
    stopOnFailure: stopOnFailure !== false, mockScenarioId, useMockProxy: useMockProxy === true }),
  mock: () => "", // A rule has no id, so its content is its name.
};
const NAME = { folder: (folder) => folder.path, mock: ruleContent };
const ITEMS = {
  collection: (col) => [col], folder: (col) => col.folders, request: (col) => col.requests,
  environment: (col) => col.environments, course: (col) => col.rides, mock: (col) => col.mock?.rules,
};
const keyOf = (kind, col, item) => JSON.stringify([kind, col.id, NAME[kind] ? NAME[kind](item) : item.id]);
const print = (kind, item) => JSON.stringify(plain(CONTENT[kind](item)));

// call(): the tool call that is running. What it makes counts from when it is saved.
function createOwn(call) {
  const own = new Map();
  // key -> print, for the marked items of these collections.
  const printed = (state, ids, marked) => {
    const found = new Map();
    for (const col of state.collections || []) {
      if (!ids.has(col.id)) continue;
      for (const kind of Object.keys(ITEMS)) for (const item of ITEMS[kind](col) || []) {
        if (!item) continue;
        const key = keyOf(kind, col, item);
        if (marked(key)) found.set(key, print(kind, item));
      }
    }
    return found;
  };
  return {
    add: (kind, col, item) => (call().made ||= new Set()).add(keyOf(kind, col, item)),
    // `item` as it was loaded, so ask before changing it.
    has(kind, col, item) {
      const key = keyOf(kind, col, item);
      return !!call()?.made?.has(key) || (own.has(key) && own.get(key) === print(kind, item));
    },
    saved(before, after, ids) {
      const made = call().made || new Set();
      const was = printed(before, ids, (key) => own.has(key)), now = printed(after, ids, (key) => own.has(key) || made.has(key));
      for (const key of [...own.keys()]) {
        if (!ids.has(JSON.parse(key)[1])) continue;
        // Not what it was left as: the person changed it, and it stays theirs.
        if (own.get(key) === was.get(key) && now.has(key)) own.set(key, now.get(key));
        else own.delete(key);
      }
      for (const key of made) if (now.has(key)) own.set(key, now.get(key));
    },
  };
}

module.exports = { createOwn };
