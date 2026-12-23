import test from "node:test";
import assert from "node:assert/strict";
import { hold, isHeld, onHold, saveInTurn, takeTurn, whenFree } from "../src/ui/saving.mjs";
import { commitSaved, mergeChanged, unsavedCollections } from "../src/ui/save-commit.mjs";

const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

test("what changes the work waits until the save is finished", async () => {
  const log = [], shown = [];
  onHold((held) => shown.push(held));
  const saved = saveInTurn(async () => { log.push("save"); await pause(20); log.push("saved"); });
  whenFree(() => log.push("copy"));
  assert.equal(isHeld(), true);
  await saved;
  log.push("drawn");
  await pause();
  whenFree(() => log.push("later"));
  assert.deepEqual(log, ["save", "saved", "drawn", "copy", "later"]);
  assert.deepEqual(shown, [true, false]);
});

test("a second save starts after the first, and a waiting command after both", async () => {
  const log = [];
  const one = saveInTurn(async () => { log.push("1"); await pause(15); log.push("1 done"); });
  const two = saveInTurn(async () => { log.push("2"); await pause(5); log.push("2 done"); });
  whenFree(() => log.push("command"));
  await Promise.all([one, two]);
  await pause();
  assert.deepEqual(log, ["1", "1 done", "2", "2 done", "command"]);
});

test("a failed save drops what waited for it and does not block the next one", async () => {
  const log = [];
  const failed = saveInTurn(async () => { await pause(); throw Error("disk full"); });
  whenFree(() => log.push("command"));
  await assert.rejects(failed, /disk full/);
  await pause();
  await saveInTurn(async () => log.push("next"));
  assert.deepEqual(log, ["next"]);
  assert.equal(isHeld(), false);
});

test("several saves in one operation keep the page still in between", async () => {
  const log = [];
  await hold(async () => {
    await saveInTurn(async () => log.push("first"));
    whenFree(() => log.push("command"));
    await pause(10);
    await saveInTurn(async () => log.push("second"));
  });
  await pause();
  assert.deepEqual(log, ["first", "second", "command"]);
});

const form = (col) => JSON.stringify(col);
const collection = (...ids) => ({ id: "c", requests: ids.map((id) => ({ id, name: "Request " + id })) });

test("a request or collection added while saving is neither emptied nor called saved", () => {
  const state = { collections: [collection("a")] };
  const snapshot = structuredClone(state);
  snapshot.collections[0].requests[0].name = "Edited";
  state.collections[0].requests.push({ id: "copy", name: "Copy" });
  state.collections.push({ id: "new", requests: [] });
  const [kept] = state.collections[0].requests;
  commitSaved(state, snapshot);
  assert.equal(state.collections[0].requests[0], kept, "the views hold on to this object");
  assert.deepEqual(state.collections[0].requests, [{ id: "a", name: "Edited" }, { id: "copy", name: "Copy" }]);
  const saved = new Map(snapshot.collections.map((col) => [col.id, form(col)]));
  assert.deepEqual([...unsavedCollections(state.collections, saved, form, () => false)], ["c", "new"]);
});

test("saving one request leaves the others as they are", () => {
  const state = { collections: [collection("a", "b")] };
  const snapshot = structuredClone(state);
  for (const request of snapshot.collections[0].requests) request.name = "Edited";
  commitSaved(state, snapshot, { cid: "c", id: "b" });
  assert.deepEqual(state.collections[0].requests.map(({ name }) => name), ["Request a", "Edited"]);
});

test("replacing a collection keeps what changed in the meantime", () => {
  const before = { id: "c", title: "Old", requests: [1], extra: true };
  const next = { id: "c", title: "Old", requests: [1, 2] };
  const untouched = structuredClone(before);
  mergeChanged(untouched, before, next);
  assert.deepEqual(untouched, next);
  const renamed = { ...structuredClone(before), title: "Renamed" };
  mergeChanged(renamed, before, next);
  assert.deepEqual(renamed, { id: "c", title: "Renamed", requests: [1, 2] });
});

test("taking over what an AI tool saved waits for a save, but does not hold the page", async () => {
  const log = [], shown = [];
  onHold((held) => shown.push(held));
  const saved = saveInTurn(async () => { log.push("save"); await pause(10); log.push("saved"); });
  const taken = takeTurn(async () => { log.push("take"); await pause(10); log.push("taken"); });
  await saved;
  assert.equal(isHeld(), false);
  whenFree(() => log.push("command"));
  const next = saveInTurn(async () => log.push("next"));
  await Promise.all([taken, next]);
  assert.deepEqual(log, ["save", "saved", "take", "command", "taken", "next"]);
  assert.deepEqual(shown, [true, false, true, false]);
  await assert.rejects(takeTurn(async () => { throw Error("unreadable"); }), /unreadable/);
  await saveInTurn(async () => log.push("after"));
  assert.equal(log.at(-1), "after");
});
