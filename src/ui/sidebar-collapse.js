import { tr } from "../i18n.mjs";

const COLLAPSED_WIDTH = 0;
const MIN_WIDTH = 200;
const MAX_WIDTH = 520;
const COLLAPSE_THRESHOLD = 160;
const STORAGE_KEY = "free-rider.sidebar-width";
let expandedWidth = 256;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function setup() {
  const root = document.documentElement;
  const resizer = document.getElementById("sidebarResizer");
  const aside = document.querySelector("aside");
  if (!resizer || !aside) return;

  function currentWidth() {
    const value = parseFloat(getComputedStyle(root).getPropertyValue("--sidebar"));
    return Number.isFinite(value) ? value : expandedWidth;
  }

  function updateAria(width, collapsed) {
    resizer.setAttribute("aria-valuemin", String(COLLAPSED_WIDTH));
    resizer.setAttribute("aria-valuemax", String(MAX_WIDTH));
    resizer.setAttribute("aria-valuenow", String(Math.round(width)));
    resizer.setAttribute(
      "aria-valuetext",
      collapsed ? tr("컬렉션 사이드바 최소화") : tr`컬렉션 사이드바 ${Math.round(width)}px`,
    );
  }

  function applyWidth(value, persist = false) {
    const collapsed = value < COLLAPSE_THRESHOLD;
    const width = collapsed ? COLLAPSED_WIDTH : clamp(value, MIN_WIDTH, MAX_WIDTH);
    if (!collapsed) expandedWidth = width;
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    root.style.setProperty("--sidebar", `${width}px`);
    updateAria(width, collapsed);
    if (persist) localStorage.setItem(STORAGE_KEY, String(width));
  }

  window.addEventListener("free-rider:language", () => {
    updateAria(currentWidth(), document.body.classList.contains("sidebar-collapsed"));
  });
  window.addEventListener("free-rider:show-sidebar", () => {
    if (document.body.classList.contains("sidebar-collapsed")) applyWidth(Math.max(expandedWidth, 260), true);
  });

  resizer.onpointerdown = (event) => {
    resizer.setPointerCapture(event.pointerId);
    const left = aside.getBoundingClientRect().left;
    const move = (moveEvent) => applyWidth(moveEvent.clientX - left);
    const up = () => {
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      applyWidth(currentWidth(), true);
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  };

  resizer.onkeydown = (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const collapsed = document.body.classList.contains("sidebar-collapsed");
    if (collapsed && event.key === "ArrowRight") {
      applyWidth(Math.max(expandedWidth, 220), true);
      return;
    }
    if (event.key === "ArrowLeft" && currentWidth() <= MIN_WIDTH) {
      applyWidth(COLLAPSED_WIDTH, true);
      return;
    }
    applyWidth(
      currentWidth() + (event.key === "ArrowLeft" ? -20 : 20),
      true,
    );
  };

  const toggle = () => {
    const collapsed = document.body.classList.contains("sidebar-collapsed");
    applyWidth(collapsed ? Math.max(expandedWidth, 260) : COLLAPSED_WIDTH, true);
  };
  resizer.ondblclick = toggle;
  window.addEventListener("free-rider:toggle-sidebar", toggle);

  const stored = localStorage.getItem(STORAGE_KEY);
  const saved = Number(stored);
  if (stored !== null && Number.isFinite(saved)) {
    if (saved >= COLLAPSE_THRESHOLD)
      expandedWidth = clamp(saved, MIN_WIDTH, MAX_WIDTH);
    applyWidth(saved);
  } else {
    applyWidth(currentWidth());
  }
}

if (document.readyState === "complete") setup();
else window.addEventListener("load", setup, { once: true });
