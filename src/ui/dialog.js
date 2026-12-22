import { $ } from "./dom.js";

export function status(text) {
  $("status").textContent = text;
}
export async function action(fn) {
  try {
    return await fn();
  } catch (e) {
    status(e.message);
    return null;
  }
}
export function modal(title, content, confirm, label = "Save") {
  const d = $("dialog");
  if (d.open) d.close();
  $("dialogTitle").textContent = title;
  $("dialogContent").replaceChildren(content);
  $("dialogConfirm").textContent = label;
  $("dialogConfirm").onclick = () =>
    action(async () => {
      if ((await confirm()) !== false) d.close();
    });
  d.showModal();
  setTimeout(() => d.querySelector("input")?.focus(), 0);
}
