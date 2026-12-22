import test from "node:test";
import assert from "node:assert/strict";
import { folderContents, removeFolder } from "../src/ui/folders.mjs";

const fixture = () => ({
  folders: [{ path: "a" }, { path: "a/b", headers: [1] }, { path: "a/b/c" }, { path: "ab" }],
  requests: [{ id: "1", group: "a" }, { id: "2", group: "a/b" }, { id: "3", group: "a/b/c" }, { id: "4", group: "ab" }, { id: "5", group: "" }],
});

test("deleting a folder keeps every request and moves it up one level", () => {
  const col = fixture();
  removeFolder(col, "a/b");
  assert.deepEqual(col.folders.map((f) => f.path), ["a", "a/c", "ab"]);
  assert.deepEqual(col.requests.map((r) => r.group), ["a", "a", "a/c", "ab", ""]);
});

test("a top-level folder empties into the collection, similar names stay", () => {
  const col = fixture();
  assert.equal(folderContents(col, "a").requests.length, 3);
  removeFolder(col, "a");
  assert.deepEqual(col.folders.map((f) => f.path), ["b", "b/c", "ab"]);
  assert.deepEqual(col.requests.map((r) => r.group), ["", "b", "b/c", "ab", ""]);
});

test("open edits follow the move", () => {
  const col = fixture(), draft = { id: "2", group: "a/b" };
  removeFolder(col, "a/b", [draft, undefined]);
  assert.equal(draft.group, "a");
});

test("a name clash changes nothing", () => {
  const col = fixture();
  col.folders.push({ path: "a/c" });
  const before = structuredClone(col);
  assert.throws(() => removeFolder(col, "a/b"), /같은 이름/);
  assert.deepEqual(col, before);
});
