// What the person types and what an AI tool saves meet in one collection.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RequestDrafts } from "../src/ui/drafts.mjs";
import { mergeSaved } from "../src/ui/merge-saved.mjs";
import changes from "../src/modules/workspace/changes.cjs";
import store from "../src/modules/workspace/index.cjs";
const { applyChanges, changesOf, reversed } = changes;

const copy = (value) => structuredClone(value);
const request = (id) => ({ id, name: id, method: "GET", url: "/" + id, body: "", headers: [{ key: "A", value: "1" }], authConfig: { type: "none" } });
const collection = (id = "shop") => ({
  id, title: "Shop", environments: [{ id: "env", name: "Local", values: { baseUrl: "http://a", KEY: "1" } }],
  folders: [], mock: { rules: [] }, requests: ["r0", "r1", "r2"].map((name) => request(name)),
});

// The page and the file, with the same steps as app.js and main.cjs.
function open(collections = [collection()]) {
  const app = { file: { collections: copy(collections) }, state: { collections: copy(collections) }, drafts: new RequestDrafts(), written: 0, seen: 0 };
  let base = new Map(copy(collections).map((col) => [col.id, col]));
  app.col = () => app.state.collections[0];
  app.typed = (id) => app.drafts.get("shop", app.col().requests.find((item) => item.id === id));
  app.agent = (change) => {
    const next = copy(app.file);
    change(next.collections[0], next);
    const wrote = changesOf(app.file, next);
    if (!wrote) return null;
    applyChanges(app.file, copy(wrote));
    app.written += 1;
    return wrote;
  };
  app.arrive = () => {
    const theirs = copy(app.file.collections);
    const changed = mergeSaved({ state: app.state, drafts: app.drafts, base, theirs });
    base = new Map(theirs.map((col) => [col.id, copy(col)]));
    app.seen = app.written;
    return changed;
  };
  app.save = (only = null) => {
    if (app.seen !== app.written) app.arrive(); // main.cjs refused the older copy.
    const snapshot = app.drafts.snapshot(app.state, only);
    app.file = { ...app.file, collections: copy(snapshot.collections) };
    for (const col of app.state.collections) for (const item of col.requests)
      if (!only || only.id === item.id) Object.assign(item, copy(snapshot.collections.find(({ id }) => id === col.id).requests.find(({ id }) => id === item.id)));
    base = new Map(copy(snapshot.collections).map((col) => [col.id, col]));
  };
  app.saved = (id) => app.file.collections[0].requests.find((item) => item.id === id);
  return app;
}

test("what the person is typing stays, and so does what the AI tool changed next to it", () => {
  const app = open(), draft = app.typed("r0");
  draft.url = "/typed";
  app.agent((col) => { col.requests[0].url = "/agent"; col.requests[0].body = "agent"; col.requests[1].url = "/other"; col.requests.push(request("made")); });
  app.arrive();
  assert.equal(app.typed("r0"), draft, "the open form keeps its object");
  assert.deepEqual([draft.url, draft.body], ["/typed", "agent"]);
  assert.equal(app.col().requests[0].url, "/agent");
  assert.equal(app.drafts.changed("shop", app.col().requests[0]), true, "still marked as not saved");
  app.save();
  assert.deepEqual(["r0", "r1", "made"].map((id) => app.saved(id).url), ["/typed", "/other", "/made"]);
});

test("an open request nobody typed in just shows the new one and has nothing to save", () => {
  const app = open(), draft = app.typed("r0");
  app.agent((col) => { col.requests[0] = { name: "new order", ...col.requests[0], url: "/agent", authConfig: { type: "bearer", token: "x" } }; });
  app.arrive();
  assert.equal(app.typed("r0"), draft);
  assert.equal(app.drafts.changed("shop", app.col().requests[0]), false);
  assert.equal(JSON.stringify(app.col()), JSON.stringify(app.file.collections[0]));
});

test("deleting on one side and editing on the other keeps the edit", () => {
  let app = open();
  app.typed("r1").body = "not finished";
  app.typed("r2");
  app.agent((col) => { col.requests = col.requests.slice(0, 1); });
  app.arrive();
  assert.deepEqual(app.col().requests.map(({ id }) => id), ["r0", "r1"], "the one being edited stays, the other goes");
  app.save();
  assert.equal(app.saved("r1").body, "not finished");

  app = open();
  app.col().requests.splice(1, 1);
  app.agent((col) => { col.requests[0].url = "/agent"; });
  app.arrive();
  assert.deepEqual(app.col().requests.map(({ id }) => id), ["r0", "r2"], "what the person deleted does not come back");

  // A whole collection.
  app = open([collection(), collection("second"), collection("third")]);
  app.state.collections[1].title = "Being renamed";
  app.agent((_col, file) => { file.collections = [file.collections[0], collection("new")]; });
  const changed = app.arrive();
  assert.deepEqual(app.state.collections.map(({ id }) => id), ["shop", "new", "second"]);
  assert.deepEqual([[...changed.added], [...changed.removed]], [["new"], ["third"]]);
});

test("lists with two of the same name, and an order the person changed", () => {
  const app = open(), draft = app.typed("r0");
  draft.headers = [{ key: "A", value: "1" }, { key: "A", value: "2" }, { key: "Mine", value: "x" }];
  app.agent((col) => { col.requests[0].headers.push({ key: "B", value: "agent" }); });
  app.arrive();
  assert.deepEqual(draft.headers.map(({ key, value }) => key + value).sort(), ["A1", "A2", "Bagent", "Minex"]);
  app.col().requests.reverse();
  app.agent((col) => { col.requests[1].url = "/agent"; col.requests.push(request("made")); });
  app.arrive();
  assert.deepEqual(app.col().requests.map(({ id }) => id), ["r2", "r1", "r0", "made"]);
});

test("three thousand random orders of typing, saving and AI changes lose nothing", () => {
  let seed = 20260719;
  const random = (count) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % count; };
  const fields = ["url", "name", "body"];
  for (let round = 0; round < 3000; round += 1) {
    const app = open(), log = [];
    const typed = new Map(), file = new Map(); // The cells as they have to be in the end.
    const removed = new Set(), made = [];
    let count = 0;
    const steps = 4 + random(12);
    for (let step = 0; step < steps; step += 1) {
      const value = `v${++count}`, act = random(9);
      const mine = app.col().requests.filter((item) => !removed.has(item.id));
      const one = mine[random(mine.length)]?.id, field = fields[random(3)];
      if (act <= 2 && one) { app.typed(one)[field] = value; typed.set(one + "." + field, value); log.push(`type ${one}.${field}=${value}`); }
      else if (act === 3) { app.col().environments[0].values.baseUrl = value; typed.set("baseUrl", value); log.push("type baseUrl=" + value); }
      else if (act === 4) {
        const saved = app.file.collections[0].requests, target = saved[random(saved.length)]?.id;
        if (target) app.agent((col) => { col.requests.find(({ id }) => id === target)[field] = value; });
        file.set(target + "." + field, value);
        log.push(`agent ${target}.${field}=${value}`);
      } else if (act === 5) {
        const id = "made" + count;
        made.push(id);
        app.agent((col) => { col.requests.push(request(id)); col.environments[0].values["K" + count] = value; });
        file.set("K" + count, value);
        log.push("agent adds " + id);
      } else if (act === 6) { app.arrive(); log.push("arrive"); }
      else if (act === 7) {
        const only = random(2) && one ? { cid: "shop", id: one } : null;
        app.save(only);
        for (const [cell, text] of typed) if (!only || cell === "baseUrl" || cell.startsWith(one + ".")) { file.set(cell, text); typed.delete(cell); }
        log.push("save " + (only?.id || "all"));
      } else if (act === 8 && mine.length > 1 && random(3) === 0 && !app.drafts.peek("shop", one)) {
        app.col().requests = app.col().requests.filter(({ id }) => id !== one);
        removed.add(one);
        log.push("person deletes " + one);
      }
    }
    app.arrive();
    const why = () => `round ${round}\n${log.join("\n")}`;
    for (const [cell, text] of typed) {
      const [id, field] = cell.split(".");
      assert.equal(cell === "baseUrl" ? app.col().environments[0].values.baseUrl : app.typed(id)[field], text, `${cell} on screen, ${why()}`);
    }
    app.save();
    const saved = app.file.collections[0];
    for (const [cell, text] of new Map([...file, ...typed])) {
      const [id, field] = cell.split(".");
      if (removed.has(id)) continue;
      assert.equal(field ? app.saved(id)?.[field] : saved.environments[0].values[cell], text, `${cell} in the file, ${why()}`);
    }
    for (const id of made) if (!removed.has(id)) assert.ok(app.saved(id), `${id} is gone, ${why()}`);
    assert.equal(new Set(saved.requests.map(({ id }) => id)).size, saved.requests.length, why());
    assert.equal(JSON.stringify(saved), JSON.stringify(app.col()), "nothing is left to save, " + why());
  }
});

test("an AI change is written only onto what it started from, and can be taken back", () => {
  const before = { collections: [collection()], selectedEnvironments: { shop: "env" }, tabs: [{ cid: "shop" }], activeCollection: "shop" };
  const after = copy(before);
  after.collections[0].title = "Changed";
  after.collections.push(collection("new"));
  after.selectedEnvironments.new = "env";
  const wrote = changesOf(before, after), value = copy(before);
  assert.equal(changesOf(before, copy(before)), null);
  applyChanges(value, wrote);
  assert.deepEqual(value.collections, after.collections);
  applyChanges(value, reversed(wrote));
  assert.deepEqual([value.collections, value.selectedEnvironments], [before.collections, before.selectedEnvironments]);

  value.collections[0].requests[0].url = "/person";
  const kept = JSON.stringify(value);
  assert.throws(() => applyChanges(value, wrote), { changedMeanwhile: true });
  assert.equal(JSON.stringify(value), kept);
});

test("the file: a refused save writes nothing, and a change made outside is read again", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fr-merge-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "workspace.enc");
  let reads = 0;
  const codec = { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text), decryptString: (bytes) => { reads += 1; return bytes.toString(); } };
  const saved = new store.WorkspaceStore(file, codec);
  assert.equal(await saved.save({ collections: [1] }), true);
  // Asked after everything that was waiting in line, not when it was called.
  let agent = 0;
  const patch = saved.patch((value) => { value.collections.push(2); agent += 1; });
  const late = saved.save({ collections: ["older copy"] }, () => agent === 0);
  assert.deepEqual([await patch, await late], [true, false]);
  assert.deepEqual((await saved.load()).collections, [1, 2]);
  const from = reads;
  (await saved.load()).collections.push("not kept");
  assert.deepEqual((await saved.load({ peek: true })).collections, [1, 2]);
  assert.equal(reads, from);
  await fs.writeFile(file, '{"formatVersion":2,"collections":[3,4]}');
  assert.deepEqual((await saved.load()).collections, [3, 4]);
});
