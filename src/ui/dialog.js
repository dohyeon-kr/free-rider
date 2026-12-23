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
  setTimeout(() => d.querySelector("input")?.focus(), 0);
}
