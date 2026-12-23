import test from "node:test";
import assert from "node:assert/strict";
import { textBlocks, binaryType, LINES_PER_BLOCK } from "../src/ui/response-text.mjs";

test("blocks join back to exactly the same text", () => {
  for (const text of ["", "one", "a\n", "\n\n", "x\n".repeat(LINES_PER_BLOCK * 3) + "end", "y".repeat(100000) + "\n" + "z".repeat(9)])
    assert.equal(textBlocks(text).map((b) => b.text).join(""), text);
});

test("long text is split and each block knows its height", () => {
  const blocks = textBlocks(Array.from({ length: 1000 }, (_, i) => i).join("\n"));
  assert.deepEqual(blocks.map((b) => b.lines), [400, 400, 200]);
});

test("binary bodies are recognised, text with a stray byte is not", () => {
  assert.equal(binaryType({ "content-type": "image/png" }, "\ufffdPNG\u0000"), "image/png");
  assert.equal(binaryType({ "Content-Type": "application/pdf; x=1" }, "%PDF\ufffd"), "application/pdf");
  assert.equal(binaryType({ "content-type": "application/octet-stream" }, "plain text"), "");
  assert.equal(binaryType({ "content-type": "text/plain" }, "caf\ufffd"), "");
  assert.equal(binaryType({ "content-type": "image/svg+xml" }, "<svg/>"), "");
  assert.equal(binaryType({}, ""), "");
});
