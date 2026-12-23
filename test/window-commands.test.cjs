const test = require("node:test");
const assert = require("node:assert/strict");
const { createWindowCommands } = require("../src/window-commands.cjs");

function setup() {
  const sent = [], state = { win: null, minimized: false, blocked: false, opened: 0 };
  const fake = () => ({
    isDestroyed: () => false, isMinimized: () => state.minimized, restore: () => { state.minimized = false; },
    webContents: { send: (_channel, shortcut) => sent.push(shortcut) },
  });
  const clock = { now: 0 };
  const commands = createWindowCommands({
    now: () => clock.now,
    getWindow: () => state.win, isBlocked: () => state.blocked,
    openWindow: () => { state.opened++; state.win = fake(); commands.pageStarted(); },
  });
  return { commands, sent, state, clock };
}
const CHANGING = ["save-request", "save-workspace", "send-request", "duplicate-request", "close-tab", "restore-tab", "rename-request", "copy-response", "cancel-request"];

test("without a window only the window opens; saving, sending and copying do not run", () => {
  const { commands, sent, state } = setup();
  for (const command of CHANGING) commands.fromMenu(command);
  assert.equal(state.opened, 1);
  commands.pageReady(true);
  assert.deepEqual(sent, []);
  commands.fromMenu("save-workspace");
  assert.deepEqual(sent, ["save-workspace"], "once the workspace is on the screen it works");
});

test("a command that only opens something runs when the page has read the workspace", () => {
  const { commands, sent } = setup();
  commands.fromMenu("settings");
  commands.fromMenu("save-workspace");
  assert.deepEqual(sent, []);
  commands.pageReady(true);
  assert.deepEqual(sent, ["settings"]);
});

test("keys and the menu wait again while the page reloads", () => {
  const { commands, sent } = setup();
  commands.fromMenu("shortcuts");
  commands.pageReady(true);
  commands.pageStarted();
  commands.fromKeys("send-request");
  commands.fromMenu("duplicate-request");
  assert.deepEqual(sent, ["shortcuts"]);
  commands.pageReady(true);
  assert.deepEqual(sent, ["shortcuts"]);
});

test("nothing that waited runs over an empty screen that could not read the file", () => {
  const { commands, sent } = setup();
  commands.fromMenu("new-request");
  commands.pageReady(false);
  assert.deepEqual(sent, []);
  assert.equal(commands.loaded, true, "saving is allowed: the original is copied first");
});

test("a minimized window comes back before anything is done to what is in it", () => {
  const { commands, sent, state } = setup();
  commands.fromMenu("quick-find");
  commands.pageReady(true);
  state.minimized = true;
  commands.fromMenu("send-request");
  assert.deepEqual([state.minimized, sent], [false, ["quick-find"]]);
  state.minimized = true;
  commands.fromMenu("settings");
  assert.deepEqual(sent, ["quick-find", "settings"]);
});

test("a file dialog holds back the menu, and a held key does not repeat", () => {
  const { commands, sent, state } = setup();
  commands.fromMenu("quick-find");
  commands.pageReady(true);
  state.blocked = true;
  commands.fromMenu("send-request");
  state.blocked = false;
  commands.fromKeys("duplicate-request", true);
  commands.fromKeys("tab-next", true);
  assert.deepEqual(sent, ["quick-find", "tab-next"]);
});

test("a key held while the window has no focus runs the menu command once", () => {
  const { commands, sent, clock } = setup();
  commands.fromMenu("quick-find");
  commands.pageReady(true);
  sent.length = 0;
  for (const at of [0, 500, 533, 566, 599]) { clock.now = at; commands.fromMenu("duplicate-request", true); }
  assert.deepEqual(sent, ["duplicate-request"]);
  clock.now = 2000;
  commands.fromMenu("duplicate-request", true);
  commands.fromMenu("duplicate-request");
  assert.equal(sent.length, 3, "a new press, and a click in the menu, run again");
  for (let time = 0; time < 3; time++) commands.fromMenu("find-next", true);
  assert.equal(sent.length, 6, "commands made for holding still repeat");
});
