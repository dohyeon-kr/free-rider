import { $, el } from "./dom.js";
import { t } from "./english.mjs";

export function status(text) {
  const node = $("status");
  text = t(text);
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
  slot.textContent = t(message);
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
// Only a button that closes the dialog: "Cancel" next to it would do the same.
const CLOSE_LABEL = "닫기";
export function modal(title, content, confirm, label = "저장") {
  const d = $("dialog"),
    confirmButton = $("dialogConfirm");
  if (d.open) d.close();
  $("dialogTitle").textContent = t(title);
  $("dialogContent").replaceChildren(
    content,
    el("p", { id: "dialogError", class: "dialog-error", role: "alert", hidden: true }),
  );
  $("dialogCancel").hidden = label === CLOSE_LABEL;
  confirmButton.textContent = t(label);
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
