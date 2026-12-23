import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "acorn";
import { ENGLISH } from "../src/english.mjs";
import { locale, setLanguage, tr } from "../src/i18n.mjs";
import { shouldConfirmDialogOnEnter } from "../src/ui/dialog-enter.mjs";
import { showSyncSummary, syncSummary } from "../src/modules/sync/review.mjs";
import { copyName } from "../src/ui/model.js";

const HANGUL = /[가-힣]/;
const SRC = new URL("../src/", import.meta.url);
// Text that stays Korean on purpose, by file.
const KEPT = {
  // The language list shows each language under its own name.
  "ui/app.js": ["한국어"],
  // "lastSync" is stored in the workspace and collection file, whose format
  // does not depend on the language. showSyncSummary() translates it on screen.
  "modules/sync/review.mjs": ["{0} · {1} 추가 · {2} 수정 · {3} 삭제", "오전", "오후"],
};

const inEnglish = (run) => {
  setLanguage("en");
  try {
    return run();
  } finally {
    setLanguage("ko");
  }
};
const placeholders = (text) => [...new Set(text.match(/\{\d+/g) || [])].sort();
const keyOf = (quasi) =>
  quasi.quasis.map((part) => part.value.cooked).reduce((all, part, index) => `${all}{${index - 1}}${part}`);

// Every Korean text in the app's code, and whether tr() translates it.
function scan() {
  const used = new Map(), loose = [], early = [];
  for (const file of readdirSync(SRC, { recursive: true })) {
    // The smoke tests press Korean buttons; no person sees their text.
    if (!/\.(m?js|cjs)$/.test(file) || /\.test\.|smoke\.cjs$|^english\.mjs$/.test(file)) continue;
    const code = readFileSync(new URL(file, SRC), "utf8");
    const note = (node, key, translated, depth) => {
      const place = `${file}:${code.slice(0, node.start).split("\n").length} ${key}`;
      if (translated) {
        used.set(key, place);
        if (!depth) early.push(place);
      } else if (HANGUL.test(key) && !KEPT[file]?.includes(key)) loose.push(place);
    };
    const walk = (node, depth) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach((item) => walk(item, depth));
      if (node.type === "CallExpression" && node.callee.name === "tr" && node.arguments[0].type === "Literal")
        return note(node, node.arguments[0].value, true, depth);
      if (node.type === "TaggedTemplateExpression" && node.tag.name === "tr") {
        note(node, keyOf(node.quasi), true, depth);
        return walk(node.quasi.expressions, depth);
      }
      if (node.type === "Literal" && typeof node.value === "string") note(node, node.value, false, depth);
      if (node.type === "TemplateLiteral") note(node, keyOf(node), false, depth);
      const inside = depth + (/Function/.test(node.type) ? 1 : 0);
      for (const [name, value] of Object.entries(node)) if (name !== "type") walk(value, inside);
    };
    walk(parse(code, { ecmaVersion: "latest", sourceType: file.endsWith(".cjs") ? "commonjs" : "module" }), 0);
  }
  const html = readFileSync(new URL("index.html", SRC), "utf8").replace(/<!--.*?-->/gs, "");
  for (const [, text, attribute] of html.matchAll(/>([^<]+)<|(?:title|placeholder|aria-label)="([^"]+)"/g)) {
    const key = (text || attribute).trim();
    if (HANGUL.test(key)) used.set(key, `index.html ${key}`);
  }
  assert.ok(used.size > 800, "the scan found the app's text");
  return { used, loose, early };
}
const app = scan();

test("every Korean text in the app goes through tr()", () => {
  assert.deepEqual(app.loose, []);
});

test("every text has an English version, and no English is left over", () => {
  assert.deepEqual([...app.used].filter(([key]) => !Object.hasOwn(ENGLISH, key)).map(([, place]) => place), []);
  assert.deepEqual(Object.keys(ENGLISH).filter((key) => !app.used.has(key)), []);
});

test("English text has no Korean and the same values as the original", () => {
  for (const [key, english] of Object.entries(ENGLISH)) {
    assert.doesNotMatch(english, HANGUL);
    assert.deepEqual(placeholders(english), placeholders(key), key);
  }
});

test("no text is fixed in one language when a file loads", () => {
  assert.deepEqual(app.early, []);
});

test("values keep their place and pick the singular or plural word", () => {
  const contents = (requests, folders) => tr`요청 ${requests}개와 하위 폴더 ${folders}개`;
  assert.equal(contents(2, 1), "요청 2개와 하위 폴더 1개");
  assert.equal(inEnglish(() => contents(2, 1)), "2 requests, 1 subfolder");
  // A name is never translated, even when it matches one of the app's own words.
  assert.equal(inEnglish(() => tr`${"저장 {1} $&"} 폴더를 삭제할까요?`), "Delete the 저장 {1} $& folder?");
  assert.equal(inEnglish(() => tr("없는 문구")), "없는 문구");
});

test("the language of the page decides when nothing else was set", async () => {
  const fresh = await import("../src/i18n.mjs?page");
  globalThis.document = { documentElement: { lang: "ko" } };
  try {
    assert.equal(fresh.tr("새 요청"), "새 요청");
    document.documentElement.lang = "en";
    assert.equal(fresh.tr("새 요청"), "New request");
    assert.equal(fresh.locale(), "en-US");
  } finally {
    delete globalThis.document;
  }
  assert.equal(locale(), undefined);
});

test("what is written to a file is the same in every language", () => {
  const stored = () => syncSummary(new Date(2026, 11, 23, 15, 4, 5), { added: 1, updated: 2, removed: 3 });
  const korean = stored();
  assert.match(korean, /1 추가 · 2 수정 · 3 삭제$/);
  assert.equal(inEnglish(stored), korean);
  assert.equal(showSyncSummary(korean), korean);
  assert.match(inEnglish(() => showSyncSummary(korean)), /1 added · 2 updated · 3 deleted$/);
  assert.doesNotMatch(inEnglish(() => showSyncSummary(korean)), HANGUL);
  const copy = () => copyName("로그인", [{ name: "로그인" }]);
  assert.equal(inEnglish(copy), copy());
  assert.equal(copyName("Login (2)", [{ name: "Login" }, { name: "Login (2)" }]), "Login (3)");
  assert.equal(copyName("Orders (2024)", [{ name: "Orders (2024)" }]), "Orders (2024) (2)");
});

test("Enter confirms the same reversible dialogs in English", () => {
  const enter = (confirmLabel) =>
    shouldConfirmDialogOnEnter({ key: "Enter", targetTagName: "INPUT", targetType: "text", confirmLabel });
  inEnglish(() => {
    for (const label of ["만들기", "저장", "이동", "URL로 시작"]) assert.equal(enter(ENGLISH[label]), true, label);
    assert.equal(enter(ENGLISH["삭제"]), false);
  });
});
