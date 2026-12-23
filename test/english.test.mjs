import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { LABELS, t, translateLabel } from "../src/ui/english.mjs";
import { shouldConfirmDialogOnEnter } from "../src/ui/dialog-enter.mjs";

const withPageLanguage = (lang, run) => {
  globalThis.document = { documentElement: { lang } };
  try {
    return run();
  } finally {
    delete globalThis.document;
  }
};

test("labels stay Korean unless the page itself is English", () => {
  assert.equal(t("새 요청"), "새 요청");
  assert.equal(withPageLanguage("ko", () => t("새 요청")), "새 요청");
  assert.equal(withPageLanguage("en", () => t("새 요청")), "New request");
  assert.equal(withPageLanguage("en", () => t(undefined)), undefined);
});

test("labels keep their icon and the names inside them", () => {
  assert.equal(translateLabel("+ 새 코스"), "+ New course");
  assert.equal(translateLabel("● 실행 중"), "● Running");
  assert.equal(translateLabel("Login 탭 닫기"), "Close Login tab");
  assert.equal(translateLabel("Login 복사본"), "Login copy");
  assert.equal(translateLabel("Login: 200 · 변수 저장: token"), "Login: 200 · Saved variables: token");
  assert.equal(
    translateLabel("안에 있는 요청 2개와 하위 폴더 1개는 지우지 않고 users 폴더로 옮깁니다."),
    "Its contents (requests: 2, folders: 1) are kept and move to the users folder.",
  );
});

test("names and response text that are not labels are left alone", () => {
  for (const text of ["회원 목록", '{"message":"저장"}', "", "Login"])
    assert.equal(translateLabel(text), text);
});

test("every English label still has its Korean original in the app", () => {
  const folder = new URL("../src/ui/", import.meta.url);
  const source = readdirSync(folder)
    .filter((name) => /\.m?js$/.test(name) && name !== "english.mjs")
    .map((name) => readFileSync(new URL(name, folder), "utf8"))
    .concat(readFileSync(new URL("../src/index.html", import.meta.url), "utf8"))
    .join("\n");
  assert.deepEqual(Object.keys(LABELS).filter((label) => !source.includes(label)), []);
});

test("Enter confirms the same reversible dialogs in English", () => {
  const enter = (confirmLabel) =>
    shouldConfirmDialogOnEnter({ key: "Enter", targetTagName: "INPUT", targetType: "text", confirmLabel });
  for (const label of ["만들기", "저장", "이동", "URL로 시작"])
    assert.equal(enter(LABELS[label]), true, label);
  assert.equal(enter(LABELS["삭제"]), false);
});
