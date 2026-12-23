import { tr } from "./i18n.mjs";

// One list of every shortcut. The window, the macOS menu, button hints and the
// shortcut screen all read it, so they always name the same keys.
//
// "mod" is ⌘ on macOS and Ctrl elsewhere. On macOS, Ctrl combinations stay with
// the system: Ctrl+E, Ctrl+K and others move and delete text in every field.
// "#" stands for each number in `numbers`. `opens` marks what only opens or shows
// something: it may run after opening the window, when nobody has seen what is in it.
const SHORTCUTS = [
  { id: "send-request", group: "request", keys: ["mod+enter"], label: () => tr("요청 보내기") },
  { id: "cancel-request", group: "request", keys: ["mod+."], label: () => tr("보내기 취소") },
  { id: "save-request", group: "request", keys: ["mod+s"], label: () => tr("현재 요청 저장") },
  { id: "save-workspace", group: "request", keys: ["mod+shift+s"], label: () => tr("모두 저장") },
  { id: "new-request", group: "request", keys: ["mod+n", "mod+t"], opens: true, label: () => tr("새 요청") },
  { id: "new-folder", group: "request", keys: ["mod+shift+n"], opens: true, label: () => tr("새 폴더") },
  { id: "duplicate-request", group: "request", keys: ["mod+d"], label: () => tr("요청 복제") },
  { id: "rename-request", group: "request", keys: ["mod+shift+r", "f2"], label: () => tr("요청 이름 변경") },
  { id: "focus-url", group: "request", keys: ["mod+l"], label: () => tr("주소 칸으로 가기") },
  { id: "request-tab", group: "request", keys: ["mod+alt+#"], numbers: 6, label: () => tr("Params ~ Docs 탭") },
  { id: "undo", group: "request", keys: ["mod+z"], elsewhere: true, label: () => tr("요청 편집 되돌리기") },
  { id: "redo", group: "request", keys: ["mod+shift+z"], elsewhere: true, label: () => tr("요청 편집 다시 적용") },

  { id: "find-response", group: "response", keys: ["mod+f"], label: () => tr("응답에서 찾기") },
  { id: "find-next", group: "response", keys: ["mod+g"], repeats: true, label: () => tr("다음 찾기") },
  { id: "find-previous", group: "response", keys: ["mod+shift+g"], repeats: true, label: () => tr("이전 찾기") },
  { id: "copy-response", group: "response", keys: ["mod+shift+c"], label: () => tr("응답 본문 복사") },
  { id: "compare-response", group: "response", keys: ["mod+shift+d"], label: () => tr("응답 비교") },
  { id: "response-tab", group: "response", keys: ["mod+alt+shift+#"], numbers: 6, label: () => tr("Body ~ Schema 탭") },

  { id: "quick-find", group: "go", keys: ["mod+k", "mod+p", "mod+shift+p"], opens: true, label: () => tr("빠른 찾기") },
  { id: "filter-requests", group: "go", keys: ["mod+shift+f"], opens: true, label: () => tr("목록에서 요청 찾기") },
  { id: "switch-environment", group: "go", keys: ["mod+shift+e"], opens: true, label: () => tr("환경 바꾸기") },
  { id: "environments", group: "go", keys: ["mod+e"], opens: true, label: () => tr("환경변수 설정") },
  { id: "toggle-sidebar", group: "go", keys: ["mod+\\"], label: () => tr("요청 목록 접기·펼치기") },
  { id: "import-collection", group: "go", keys: ["mod+o"], opens: true, label: () => tr("컬렉션 파일 가져오기") },
  { id: "settings", group: "go", keys: ["mod+,"], opens: true, label: () => tr("설정 열기") },
  { id: "shortcuts", group: "go", keys: ["mod+/"], opens: true, label: () => tr("키보드 단축키") },

  { id: "close-tab", group: "tabs", keys: ["mod+w"], label: () => tr("탭 닫기") },
  { id: "restore-tab", group: "tabs", keys: ["mod+shift+t"], repeats: true, label: () => tr("닫은 탭 다시 열기") },
  { id: "tab-next", group: "tabs", keys: ["ctrl+tab", "mod+shift+]", "mod+alt+arrowright"], repeats: true, label: () => tr("다음 탭") },
  { id: "tab-previous", group: "tabs", keys: ["ctrl+shift+tab", "mod+shift+[", "mod+alt+arrowleft"], repeats: true, label: () => tr("이전 탭") },
  { id: "move-tab-left", group: "tabs", keys: ["mod+["], repeats: true, label: () => tr("탭을 왼쪽으로 옮기기") },
  { id: "move-tab-right", group: "tabs", keys: ["mod+]"], repeats: true, label: () => tr("탭을 오른쪽으로 옮기기") },
  { id: "select-tab", group: "tabs", keys: ["mod+#"], numbers: 9, label: () => tr("탭 바로 가기 (9 = 마지막)") },
];
const byId = new Map(SHORTCUTS.map((item) => [item.id, item]));

export const isMac = () =>
  globalThis.process?.platform ? process.platform === "darwin" : /Mac/i.test(globalThis.navigator?.platform || "");

const commands = new Map();
for (const { id, keys, numbers, elsewhere } of SHORTCUTS) {
  if (elsewhere) continue;
  for (const key of keys)
    if (numbers)
      for (let number = 1; number <= numbers; number++) commands.set(key.replace("#", number), `${id}-${number}`);
    else commands.set(key, id);
}

const CODES = {
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Slash: "/", Period: ".", Comma: ",",
};
// With a Korean keyboard, or with Shift or Option held, the typed character is
// not the one printed on the key ("ㅏ", "{", "¡"), so the key's place decides.
// Zooming stays with the system: "-" and "+" sit where "/" and "]" are on other keyboards.
function pressedKey({ key = "", code = "", alt }) {
  const typed = String(key).toLowerCase();
  if (/^[-+=]$/.test(typed) && !alt) return typed;
  if (/^[a-z0-9[\]\\/.,]$/.test(typed) || (typed.length > 1 && typed !== "dead" && typed !== "process")) return typed;
  return CODES[code] || (/^(?:Key|Digit)(\w)$/.exec(code)?.[1] || typed).toLowerCase();
}

// Returns the command for one key press, or null. Takes Electron's input or
// the same fields of a browser event.
export function resolveShortcut(input, { mac = isMac() } = {}) {
  if (input.type && input.type !== "keyDown") return null;
  const { meta, control, alt, shift } = input;
  const key = pressedKey(input);
  // Ctrl+Alt is AltGr on many keyboards: "Ctrl+Alt+3" there may be a typed "#".
  if (!mac && control && alt && !shift && String(input.key).length === 1 && !/^[0-9]$/.test(input.key)) return null;
  const mod = mac ? meta : meta || control;
  const parts = [];
  if (key === "tab") {
    if (meta || !control) return null;
    parts.push("ctrl");
  } else {
    if (mac && control) return null;
    if (mod) parts.push("mod");
  }
  if (alt) parts.push("alt");
  if (shift) parts.push("shift");
  return commands.get([...parts, key].join("+")) || null;
}

// Holding a key down repeats moving between tabs, but never sends or copies twice.
export const repeats = (command) => byId.get(command)?.repeats === true;

export const onlyOpens = (command) => byId.get(command)?.opens === true;

const NAMES = { enter: "Enter", tab: "Tab", arrowleft: "←", arrowright: "→" };
const MAC = [["ctrl", "⌃"], ["alt", "⌥"], ["shift", "⇧"], ["mod", "⌘"]];
const OTHER = [["mod", "Ctrl"], ["ctrl", "Ctrl"], ["alt", "Alt"], ["shift", "Shift"]];
function formatKeys(keys, { mac = isMac(), numbers = 0 } = {}) {
  const parts = keys.split("+"), key = parts.pop();
  const name = key === "#" ? `1–${numbers}` : NAMES[key] || key.toUpperCase();
  const held = (mac ? MAC : OTHER).filter(([part]) => parts.includes(part)).map(([, sign]) => sign);
  return mac ? held.join("") + name : [...held, name].join("+");
}

// The keys of one shortcut as people read them: ["⌘K", "⌘P"]. A number picks one of a row.
export function shortcutKeys(id, { mac, number } = {}) {
  const { keys, numbers } = byId.get(id);
  return keys.map((key) => formatKeys(number ? key.replace("#", number) : key, { mac, numbers }));
}
// "요청 보내기 · ⌘Enter", for button hints.
export const withKeys = (label, id, options) => `${label} · ${shortcutKeys(id, options)[0]}`;
export const shortcutLabel = (id) => byId.get(id).label();

// The same keys in the form Electron's menu wants: "Command+Shift+S".
export function menuItem(id, send) {
  const { keys, label } = byId.get(id);
  const names = { mod: "Command", ctrl: "Control", alt: "Alt", shift: "Shift", enter: "Enter", tab: "Tab" };
  return {
    label: label(),
    accelerator: keys[0].split("+").map((part) => names[part] || part.toUpperCase()).join("+"),
    // Electron says whether the keys or the pointer chose it.
    click: (_item, _window, event) => send(id, event?.triggeredByAccelerator === true),
  };
}

export function shortcutGroups({ mac, settings = true } = {}) {
  const titles = { request: tr("요청"), response: tr("응답"), go: tr("찾기와 이동"), tabs: tr("탭") };
  return Object.entries(titles).map(([group, title]) => ({
    title,
    items: SHORTCUTS.filter((item) => item.group === group && (settings || item.id !== "settings"))
      .map(({ id }) => ({ id, label: shortcutLabel(id), keys: shortcutKeys(id, { mac }) })),
  }));
}
