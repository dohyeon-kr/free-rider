import { tr } from "../i18n.mjs";

const reversibleLabels = () => [tr("만들기"), tr("저장"), tr("이동"), tr("URL로 시작")];
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "file",
  "radio",
  "reset",
  "submit",
]);

export function shouldConfirmDialogOnEnter({
  key,
  isComposing = false,
  targetTagName = "",
  targetType = "text",
  confirmLabel = "",
}) {
  if (key !== "Enter" || isComposing) return false;
  if (targetTagName.toUpperCase() !== "INPUT") return false;
  if (NON_TEXT_INPUT_TYPES.has(targetType.toLowerCase())) return false;
  return reversibleLabels().includes(confirmLabel.trim());
}

export function installDialogEnterConfirm(documentRef = document) {
  const dialog = documentRef.getElementById("dialog");
  const confirmButton = documentRef.getElementById("dialogConfirm");
  if (!dialog || !confirmButton) return;

  dialog.addEventListener("keydown", (event) => {
    const target = event.target;
    if (event.key !== "Enter" || target?.tagName !== "INPUT") return;
    if (event.isComposing || event.keyCode === 229) return;

    // A dialog form currently uses method="dialog" and the cancel button is
    // the implicit submitter. Prevent that browser default for all input Enter
    // presses so Enter never closes an input modal by accident.
    event.preventDefault();

    if (
      shouldConfirmDialogOnEnter({
        key: event.key,
        isComposing: event.isComposing,
        targetTagName: target.tagName,
        targetType: target.type,
        confirmLabel: confirmButton.textContent || "",
      })
    ) {
      event.stopPropagation();
      confirmButton.click();
    }
  });
}

// A key held down since before a dialog or a menu opened must not press what it finds
// there. A text area keeps Enter for new lines, and text fields keep the space bar.
export function isHeldPress({ key, repeat = false, tagName = "", type = "" }) {
  if (!repeat) return false;
  const tag = tagName.toUpperCase();
  if (key === "Enter") return tag !== "TEXTAREA";
  return key === " " && tag !== "TEXTAREA" && (tag !== "INPUT" || NON_TEXT_INPUT_TYPES.has(type.toLowerCase()));
}
export function installHeldKeyGuard(documentRef = document) {
  const surface = (event) => event.target?.closest?.("dialog, .menu") || null;
  const block = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  let pressedIn = null;
  documentRef.addEventListener("keydown", (event) => {
    if (!event.repeat) pressedIn = surface(event);
    if (surface(event) && isHeldPress({ key: event.key, repeat: event.repeat, tagName: event.target.tagName, type: event.target.type })) block(event);
  }, true);
  // The second half of the press that opened it.
  documentRef.addEventListener("keypress", (event) => {
    if (event.key === "Enter" && surface(event) && surface(event) !== pressedIn) block(event);
  }, true);
}

if (typeof document !== "undefined") {
  installDialogEnterConfirm(document);
  installHeldKeyGuard(document);
}
