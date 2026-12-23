import assert from "node:assert/strict";
import test from "node:test";

import { setLanguage } from "../src/i18n.mjs";
import { isHeldPress, shouldConfirmDialogOnEnter } from "../src/ui/dialog-enter.mjs";

test("Enter confirms reversible text input dialogs", (t) => {
  setLanguage("en");
  t.after(() => setLanguage("ko"));
  assert.equal(
    shouldConfirmDialogOnEnter({
      key: "Enter",
      targetTagName: "INPUT",
      targetType: "text",
      confirmLabel: "Create",
    }),
    true,
  );

  assert.equal(
    shouldConfirmDialogOnEnter({
      key: "Enter",
      targetTagName: "INPUT",
      targetType: "text",
      confirmLabel: "Save",
    }),
    true,
  );
});

test("Enter confirms the labels the app uses for typing a name", () => {
  for (const confirmLabel of ["만들기", "저장", "이동", "URL로 시작"])
    assert.equal(
      shouldConfirmDialogOnEnter({ key: "Enter", targetTagName: "INPUT", confirmLabel }),
      true,
      confirmLabel,
    );
  for (const confirmLabel of ["삭제", "커밋", "저장 후 커밋", "바꾸기", "저장하고 닫기", "내보내기"])
    assert.equal(
      shouldConfirmDialogOnEnter({ key: "Enter", targetTagName: "INPUT", confirmLabel }),
      false,
      confirmLabel,
    );
});

test("Enter does not confirm destructive dialogs", (t) => {
  setLanguage("en");
  t.after(() => setLanguage("ko"));
  assert.equal(
    shouldConfirmDialogOnEnter({
      key: "Enter",
      targetTagName: "INPUT",
      targetType: "text",
      confirmLabel: "Delete",
    }),
    false,
  );
});

test("Enter does not hijack textarea or IME composition", () => {
  assert.equal(
    shouldConfirmDialogOnEnter({
      key: "Enter",
      targetTagName: "TEXTAREA",
      targetType: "text",
      confirmLabel: "Save",
    }),
    false,
  );

  assert.equal(
    shouldConfirmDialogOnEnter({
      key: "Enter",
      isComposing: true,
      targetTagName: "INPUT",
      targetType: "text",
      confirmLabel: "Save",
    }),
    false,
  );
});

test("a key held since before the dialog opened presses nothing in it", () => {
  const held = (key, tagName, type) => isHeldPress({ key, repeat: true, tagName, type });
  for (const [tag, type] of [["BUTTON", "button"], ["INPUT", "text"], ["INPUT", "checkbox"], ["SELECT", ""]]) assert.equal(held("Enter", tag, type), true, tag);
  assert.equal(held(" ", "BUTTON"), true);
  assert.equal(held(" ", "INPUT", "checkbox"), true);
  assert.equal(held(" ", "INPUT", "text"), false, "spaces in a name");
  assert.equal(held("Enter", "TEXTAREA"), false, "new lines in a text");
  assert.equal(held("a", "INPUT", "text"), false);
  assert.equal(isHeldPress({ key: "Enter", repeat: false, tagName: "BUTTON" }), false);
});
