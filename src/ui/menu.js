import { el } from "./dom.js";

const EDGE = 8;

function placeMenu(menu, at) {
  const rect = at instanceof Element
    ? at.getBoundingClientRect()
    : { left: at.clientX, top: at.clientY, bottom: at.clientY - 4 };
  const { width, height } = menu.getBoundingClientRect();
  const below = rect.bottom + 4;
  menu.style.left = Math.max(EDGE, Math.min(rect.left, innerWidth - width - EDGE)) + "px";
  menu.style.top = (below + height <= innerHeight - EDGE ? below : Math.max(EDGE, rect.top - height - 4)) + "px";
}

// Opens a menu under a button, or where the pointer was in an event. One is open at a time.
export function openMenu(title, items, at) {
  // A right-click opens while the button is still down, and letting go would close the menu.
  if (at.buttons) {
    addEventListener("pointerup", () => setTimeout(() => showMenu(title, items, at)), { once: true });
    return;
  }
  showMenu(title, items, at);
}
function showMenu(title, items, at) {
  document.getElementById("itemMenu")?.remove();
  const menu = el("div", { id: "itemMenu", class: "menu", role: "menu", "aria-label": title, popover: "auto" }, items);
  for (const item of menu.children) item.setAttribute("role", "menuitem");
  // Close first: focus goes back to the button, and a dialog opened next returns there too.
  menu.addEventListener("click", (event) => {
    if (event.target.closest("button")) menu.hidePopover();
  }, true);
  menu.addEventListener("toggle", (event) => {
    if (event.newState === "closed") menu.remove();
  });
  document.body.append(menu);
  menu.showPopover();
  placeMenu(menu, at);
  menu.querySelector("button:enabled")?.focus();
}

export function closeMenus() {
  for (const menu of document.querySelectorAll(".menu:popover-open")) menu.hidePopover();
}

// The menus written in index.html open the same way.
export function placeUnder(menu, anchor) {
  menu.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    anchor.setAttribute("aria-expanded", String(open));
    if (!open) return;
    placeMenu(menu, anchor);
    menu.querySelector("button:enabled")?.focus();
  });
}

document.addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const menu = step && event.target.closest?.(".menu");
  if (!menu) return;
  event.preventDefault();
  const items = [...menu.querySelectorAll("button:enabled")];
  items[(items.indexOf(event.target) + step + items.length) % items.length]?.focus();
});
