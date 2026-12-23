import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shortcutGroups } from "../src/shortcut-keys.mjs";

// The guides list the same keys as the app.
test("the guides name every shortcut, and no other", () => {
  const keys = shortcutGroups({ mac: true }).flatMap(({ items }) => items).flatMap(({ keys }) => keys)
    .flatMap((key) => { const range = /^(.*)1–(\d)$/.exec(key); return range ? [range[1] + "1", range[1] + range[2]] : [key]; });
  for (const page of ["guide/requests.md", "en/guide/requests.md"]) {
    const [, text] = readFileSync(new URL(`../docs/site/${page}`, import.meta.url), "utf8").split("{#shortcuts}");
    const written = [...text.split("|").slice(1).join("|").matchAll(/<kbd>(.*?)<\/kbd>/g)].map(([, key]) => key.replace("&#92;", "\\"));
    assert.deepEqual([...written].sort(), [...keys].sort(), page);
  }
});
