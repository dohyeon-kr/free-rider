const { menuItem } = require("./shortcut-keys.mjs");
const { tr } = require("./i18n.mjs");

// Electron's default macOS menu, but with the product name and the app's own
// commands. app.name is the package name ("open-api-client") and must stay so:
// the data folder and the keychain item are named after it.
//
// The keys come from shortcut-keys.mjs. A focused window handles them before the
// menu does, so a command never runs twice. window-commands.cjs decides what runs.
function macMenu(name, send) {
  const item = (id) => menuItem(id, send);
  const line = { type: "separator" };
  return [
    {
      role: "appMenu",
      submenu: [
        { role: "about", label: tr`${name} 정보` },
        line,
        item("settings"),
        line,
        { role: "services", label: tr("서비스") },
        line,
        { role: "hide", label: tr`${name} 가리기` },
        { role: "hideOthers", label: tr("기타 가리기") },
        { role: "unhide", label: tr("모두 보기") },
        line,
        { role: "quit", label: tr`${name} 종료` },
      ],
    },
    {
      role: "fileMenu",
      label: tr("파일"),
      submenu: [
        item("new-request"),
        item("new-folder"),
        item("import-collection"),
        line,
        item("save-request"),
        item("save-workspace"),
        line,
        item("restore-tab"),
        item("close-tab"),
        // No key of its own: Cmd+W closes a tab.
        { label: tr("창 닫기"), click: (_item, window) => window?.close() },
      ],
    },
    {
      role: "editMenu",
      label: tr("편집"),
      submenu: [
        { role: "undo", label: tr("실행 취소") },
        { role: "redo", label: tr("실행 복귀") },
        line,
        { role: "cut", label: tr("오려두기") },
        { role: "copy", label: tr("복사하기") },
        { role: "paste", label: tr("붙여넣기") },
        { role: "pasteAndMatchStyle", label: tr("서식 없이 붙여넣기") },
        { role: "delete", label: tr("삭제") },
        { role: "selectAll", label: tr("전체 선택") },
        line,
        item("find-response"),
        item("find-next"),
        item("find-previous"),
      ],
    },
    {
      role: "viewMenu",
      label: tr("보기"),
      submenu: [
        item("quick-find"),
        item("filter-requests"),
        item("switch-environment"),
        item("environments"),
        item("toggle-sidebar"),
        line,
        item("tab-next"),
        item("tab-previous"),
        line,
        item("shortcuts"),
        line,
        // Shift+Cmd+R, Electron's "force reload", renames a request here.
        { role: "reload", label: tr("새로고침") },
        { role: "toggleDevTools", label: tr("개발자 도구") },
        line,
        { role: "resetZoom", label: tr("실제 크기") },
        { role: "zoomIn", label: tr("확대") },
        { role: "zoomOut", label: tr("축소") },
        line,
        { role: "togglefullscreen", label: tr("전체 화면") },
      ],
    },
    {
      label: tr("요청"),
      submenu: [
        item("send-request"),
        item("cancel-request"),
        line,
        item("focus-url"),
        item("duplicate-request"),
        item("rename-request"),
        line,
        item("compare-response"),
        item("copy-response"),
      ],
    },
    {
      role: "windowMenu",
      label: tr("윈도우"),
      submenu: [
        { role: "minimize", label: tr("최소화") },
        { role: "zoom", label: tr("확대/축소") },
        line,
        { role: "front", label: tr("모두 앞으로 가져오기") },
      ],
    },
  ];
}
module.exports = { macMenu };
