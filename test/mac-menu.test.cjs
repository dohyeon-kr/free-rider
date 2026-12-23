const test = require("node:test");
const assert = require("node:assert/strict");
const { macMenu } = require("../src/mac-menu.cjs");
const { setLanguage } = require("../src/i18n.mjs");
const { resolveShortcut, shortcutKeys } = require("../src/shortcut-keys.mjs");

const inLanguage = (language, run) => {
  setLanguage(language);
  try { return run(); } finally { setLanguage("ko"); }
};
const items = (menu) => menu.flatMap(({ submenu }) => submenu).filter(({ type }) => type !== "separator");

test("the macOS menu shows the product name and keeps the standard menus", () => {
  const menu = inLanguage("en", () => macMenu("Free Rider"));
  const [appMenu, ...rest] = menu;
  assert.deepEqual(appMenu.submenu.filter((item) => item.label).map((item) => [item.role, item.label]), [
    ["about", "About Free Rider"], [undefined, "Open settings"], ["services", "Services"], ["hide", "Hide Free Rider"],
    ["hideOthers", "Hide Others"], ["unhide", "Show All"], ["quit", "Quit Free Rider"],
  ]);
  assert.deepEqual(rest.map((item) => item.role || item.label), ["fileMenu", "editMenu", "viewMenu", "Requests", "windowMenu"]);
  assert.deepEqual(rest[1].submenu.filter(({ role }) => role).map(({ role }) => role),
    ["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll"]);
});

test("the menu is in the language of the app", () => {
  for (const item of items(inLanguage("ko", () => macMenu("Free Rider")))) assert.match(item.label, /[가-힣]/);
  for (const item of items(inLanguage("en", () => macMenu("Free Rider")))) assert.doesNotMatch(item.label, /[가-힣]/);
});

test("each command in the menu has the keys the window answers to", () => {
  const sent = [];
  const commands = items(macMenu("Free Rider", (id) => sent.push(id))).filter(({ accelerator }) => accelerator);
  assert.ok(commands.length > 20);
  for (const { accelerator, click } of commands) {
    click();
    const id = sent.at(-1), parts = accelerator.split("+"), key = parts.pop();
    const held = (name) => parts.includes(name);
    assert.equal(resolveShortcut({
      type: "keyDown", key, meta: held("Command"), control: held("Control"), alt: held("Alt"), shift: held("Shift"),
    }, { mac: true }), id);
    const signs = [["Control", "⌃"], ["Alt", "⌥"], ["Shift", "⇧"], ["Command", "⌘"]].filter(([name]) => held(name)).map(([, sign]) => sign).join("");
    assert.equal(signs + key, shortcutKeys(id, { mac: true })[0]);
  }
  // A role brings its own keys; none of them may be a command here.
  const roles = items(macMenu("Free Rider")).map(({ role }) => role);
  assert.ok(!roles.includes("forceReload") && !roles.includes("close"));
});
