import { $, el } from "./dom.js";
import { tr } from "../i18n.mjs";

export function status(text) {
  const node = $("status");
  node.textContent = text;
  node.title = text;
  node.classList?.remove("error");
}
// The footer is dimmed behind an open dialog, so say it in the dialog too.
export function showError(message) {
  status(message);
  $("status").classList?.add("error");
  const slot = $("dialog").open && $("dialogError");
  if (!slot) return;
  slot.textContent = message;
  slot.hidden = false;
  slot.scrollIntoView?.({ block: "nearest" });
}
export async function action(fn) {
  try {
    return await fn();
  } catch (e) {
    showError(e.message);
    return null;
  }
}
const destructiveLabels = () => [tr("삭제"), tr("제거"), tr("모두 삭제"), tr("모두 지우기")];
export function modal(title, content, confirm, label = tr("저장")) {
  const d = $("dialog"),
    confirmButton = $("dialogConfirm");
  if (d.open) d.close();
  $("dialogTitle").textContent = title;
  $("dialogContent").replaceChildren(
    content,
    el("p", { id: "dialogError", class: "dialog-error", role: "alert", hidden: true }),
  );
  // "Cancel" next to a button that only closes the dialog would do the same.
  $("dialogCancel").hidden = label === tr("닫기");
  confirmButton.textContent = label;
  confirmButton.className =
    label === tr("닫기") ? "" : destructiveLabels().includes(label) ? "danger-fill" : "primary";
  confirmButton.disabled = false;
  confirmButton.onclick = () =>
    action(async () => {
      $("dialogError").hidden = true;
      confirmButton.disabled = true;
      try {
        if ((await confirm()) !== false) d.close();
      } finally {
        confirmButton.disabled = false;
      }
    });
  d.showModal();
  // Never on a button that cannot be undone, which the browser would pick when it comes
  // first: "Cancel", or "Close" where there is nothing to cancel.
  const safe = $("dialogCancel").hidden ? confirmButton : $("dialogCancel");
  safe.focus();
  const first = firstControl($("dialogContent"));
  if (first) setTimeout(() => { if (d.open && first.isConnected) first.focus(); });
}
// What the person types comes first, even below a list; then something else to fill in or
// choose. A plain button is only taken when it says so.
const firstControl = (content) => {
  const usable = (selector) => [...content.querySelectorAll(selector)].find((node) => !node.disabled && node.getClientRects().length);
  return usable("input") || usable("textarea, select, [data-first]");
};
