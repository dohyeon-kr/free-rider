import test from "node:test";
import assert from "node:assert/strict";
import {
  commitWorkspaceMutation,
  getWorkspaceState,
  trackWorkspaceState,
} from "../src/ui/workspace-state.mjs";

test("commitWorkspaceMutation mutates the tracked live state before persisting", async () => {
  const state = {
    collections: [{ id: "a" }, { id: "b" }],
    activeCollection: "a",
    tabs: [{ cid: "a", kind: "overview", id: null }],
  };
  trackWorkspaceState(state);
  let persisted = null;

  await commitWorkspaceMutation((live) => {
    live.collections = live.collections.filter((collection) => collection.id !== "a");
    live.activeCollection = "b";
    live.tabs = [];
  }, async () => {
    persisted = structuredClone(getWorkspaceState());
  });

  assert.deepEqual(state, {
    collections: [{ id: "b" }],
    activeCollection: "b",
    tabs: [],
  });
  assert.deepEqual(persisted, state);
});

test("commitWorkspaceMutation restores the same live state object when persistence fails", async () => {
  const state = {
    collections: [{ id: "a" }],
    activeCollection: "a",
    tabs: [],
  };
  const originalReference = trackWorkspaceState(state);

  await assert.rejects(
    commitWorkspaceMutation((live) => {
      live.collections = [];
      live.activeCollection = null;
    }, async () => {
      throw new Error("disk failed");
    }),
    /disk failed/,
  );

  assert.equal(getWorkspaceState(), originalReference);
  assert.deepEqual(state, {
    collections: [{ id: "a" }],
    activeCollection: "a",
    tabs: [],
  });
});

test("a failed deletion brings back the collection, and keeps what an AI tool saved meanwhile", async () => {
  const state = { collections: [{ id: "a", requests: [] }, { id: "b", title: "B", requests: [] }], activeCollection: "a", tabs: [{ cid: "a", kind: "overview", id: null }] };
  trackWorkspaceState(state);
  await assert.rejects(commitWorkspaceMutation((live) => {
    live.collections = live.collections.filter(({ id }) => id !== "a");
    live.activeCollection = "b";
    live.tabs = [];
  }, async () => {
    state.collections[0].requests.push({ id: "made" });
    state.collections.push({ id: "new" });
    throw Error("disk failed");
  }), /disk failed/);
  assert.deepEqual(state.collections, [{ id: "a", requests: [] }, { id: "b", title: "B", requests: [{ id: "made" }] }, { id: "new" }]);
  assert.deepEqual([state.activeCollection, state.tabs], ["a", [{ cid: "a", kind: "overview", id: null }]]);
});
