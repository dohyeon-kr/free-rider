const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { WorkspaceStore } = require("../src/modules/workspace/index.cjs");
const codec = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from("enc:" + text),
  decryptString(bytes) {
    const text = bytes.toString();
    if (!text.startsWith("enc:")) throw Error("cannot decrypt");
    return text.slice(4);
  },
};
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fr-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, "workspace.enc") };
}

test("saving after an unreadable load keeps the original file", async (t) => {
  const { dir, file } = await setup(t);
  await fs.writeFile(file, "damaged but maybe recoverable");
  const store = new WorkspaceStore(file, codec);
  await assert.rejects(store.load(), /읽지 못했습니다/);
  await store.save({ collections: [] });
  await store.save({ collections: [1] });
  const kept = (await fs.readdir(dir)).filter((name) => name.includes(".unreadable-"));
  assert.equal(kept.length, 1, "one backup, made before the first overwrite");
  assert.equal(await fs.readFile(path.join(dir, kept[0]), "utf8"), "damaged but maybe recoverable");
  assert.deepEqual((await store.load()).collections, [1]);
});

test("a normal save makes no backup", async (t) => {
  const { dir, file } = await setup(t);
  const store = new WorkspaceStore(file, codec);
  assert.equal(await store.load(), null);
  await store.save({ collections: [] });
  assert.deepEqual(await fs.readdir(dir), ["workspace.enc"]);
});

test("patch changes only what it is asked to and never creates a file", async (t) => {
  const { dir, file } = await setup(t);
  const store = new WorkspaceStore(file, codec);
  assert.equal(await store.patch((value) => { value.selected = 1; }), false);
  assert.deepEqual(await fs.readdir(dir), []);
  await store.save({ collections: ["kept"], selected: 0 });
  const [, patched] = await Promise.all([
    store.save({ collections: ["newer"], selected: 0 }),
    store.patch((value) => { value.selected = 2; }),
  ]);
  assert.equal(patched, true);
  assert.deepEqual(await store.load(), { collections: ["newer"], selected: 2, formatVersion: 2 });
});

test("a read for MCP does not cancel the backup of an unreadable file", async (t) => {
  const { dir, file } = await setup(t);
  await fs.writeFile(file, 'enc:{"collections":["only copy"]}');
  let denied = true;
  const store = new WorkspaceStore(file, { ...codec, decryptString: (bytes) => { if (denied) throw Error("denied"); return codec.decryptString(bytes); } });
  await assert.rejects(store.load());
  denied = false;
  assert.deepEqual((await store.load({ peek: true })).collections, ["only copy"]);
  await store.save({ collections: [] });
  const kept = (await fs.readdir(dir)).filter((name) => name.includes(".unreadable-"));
  assert.equal(kept.length, 1);
  assert.match(await fs.readFile(path.join(dir, kept[0]), "utf8"), /only copy/);
});

test("the file before the last save is kept, unless only a few fields change", async (t) => {
  const { dir, file } = await setup(t);
  const store = new WorkspaceStore(file, codec, { backup: true });
  await store.save({ collections: ["first"] });
  assert.deepEqual(await fs.readdir(dir), ["workspace.enc"], "there is nothing to keep yet");
  await store.save({ collections: ["second"] });
  await store.patch((value) => { value.selected = 1; });
  const kept = await fs.readFile(file + ".bak");
  assert.ok(kept.toString().startsWith("enc:"));
  assert.deepEqual(JSON.parse(codec.decryptString(kept)).collections, ["first"]);
  assert.deepEqual((await fs.readdir(dir)).sort(), ["workspace.enc", "workspace.enc.bak"]);
});

test("a screen that could not show the file keeps the original before saving", async (t) => {
  const { dir, file } = await setup(t);
  const store = new WorkspaceStore(file, codec);
  await store.save({ collections: "not a list" });
  await store.load();
  store.keepOriginal();
  await store.save({ collections: [] });
  assert.equal((await fs.readdir(dir)).filter((name) => name.includes(".unreadable-")).length, 1);
});

test("what an AI tool saves keeps the file before it as well, and is refused where the screen shows something else", async (t) => {
  const { file } = await setup(t);
  const store = new WorkspaceStore(file, codec, { backup: true });
  await store.save({ collections: ["first"] });
  assert.equal(await store.patch((value) => { value.collections = ["agent"]; }, { create: true, backup: true }), true);
  assert.deepEqual(JSON.parse(codec.decryptString(await fs.readFile(file + ".bak"))).collections, ["first"]);
  assert.equal(await store.save({ collections: ["old copy"] }, () => false), false);
  assert.deepEqual(JSON.parse(codec.decryptString(await fs.readFile(file + ".bak"))).collections, ["first"], "a save that was turned down leaves the backup alone");
  store.keepOriginal();
  assert.equal(await store.patch((value) => { value.collections = []; }, { create: true, backup: true }), false);
  assert.deepEqual(JSON.parse(codec.decryptString(await fs.readFile(file))).collections, ["agent"]);
});
