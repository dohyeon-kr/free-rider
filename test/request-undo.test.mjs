import test from "node:test";
import assert from "node:assert/strict";
import { undoesRequestEdit } from "../src/ui/request-history.mjs";
import { RequestDrafts } from "../src/ui/drafts.mjs";

const node = (tagName, ...ancestors) => ({ tagName, closest: (selector) => ancestors.includes(selector) || null });

test("undo reverts the request only while a request field is being edited", () => {
  assert.equal(undoesRequestEdit(node("INPUT", ".request-view")), true);
  assert.equal(undoesRequestEdit(node("BODY")), true);
  assert.equal(undoesRequestEdit(null), true);
  assert.equal(undoesRequestEdit(node("INPUT")), false, "sidebar search");
  assert.equal(undoesRequestEdit(node("TEXTAREA", ".request-view", ".realtime-composer")), false, "message composer");
  assert.equal(undoesRequestEdit(node("INPUT", ".request-view", ".response-pane")), false, "find in response");
});

test("a collection snapshot includes every open draft of that collection only", () => {
  const drafts = new RequestDrafts();
  const state = { collections: [
    { id: "a", requests: [{ id: "1", name: "old" }, { id: "2", name: "closed" }] },
    { id: "b", requests: [{ id: "1", name: "old" }] },
  ] };
  drafts.get("a", state.collections[0].requests[0]).name = "new";
  drafts.get("b", state.collections[1].requests[0]).name = "new";
  const next = drafts.snapshot(state, { cid: "a" });
  assert.deepEqual(next.collections.map((c) => c.requests.map((r) => r.name)), [["new", "closed"], ["old"]]);
  assert.equal(drafts.peek("a", "2"), undefined, "looking does not open a draft");
});
