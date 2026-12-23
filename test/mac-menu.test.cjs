const test = require("node:test");
const assert = require("node:assert/strict");
const { macMenu } = require("../src/mac-menu.cjs");

test("the macOS menu shows the product name and keeps the standard menus", () => {
  const [appMenu, ...rest] = macMenu("Free Rider");
  assert.deepEqual(appMenu.submenu.filter((item) => item.label).map((item) => [item.role, item.label]), [
    ["about", "About Free Rider"], [undefined, "Settings…"], ["hide", "Hide Free Rider"], ["quit", "Quit Free Rider"],
  ]);
  assert.deepEqual(rest.map((item) => item.role), ["fileMenu", "editMenu", "viewMenu", "windowMenu"]);
});
