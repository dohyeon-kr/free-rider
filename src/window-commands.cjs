const { onlyOpens, repeats } = require("./shortcut-keys.mjs");

// Decides which commands of the menu and the keyboard reach the window.
//
// Saving, sending, copying or closing acts on what is on the screen, so it needs a
// window in view whose page has read the workspace. Without one, a command only
// brings the window back; one that merely opens something runs once the page is ready.
const HELD = 700; // Longer than the pause before a held key starts to repeat.
function createWindowCommands({ getWindow, openWindow, isBlocked = () => false, now = Date.now }) {
  let loaded = false, waiting = null, pressed = { shortcut: null, at: 0 };
  const inView = (win) => win && !win.isDestroyed() && !win.isMinimized();
  function run(shortcut) {
    if (isBlocked()) return;
    const win = getWindow();
    if (loaded && inView(win)) return win.webContents.send("ui-shortcut", shortcut);
    if (onlyOpens(shortcut)) waiting = shortcut;
    if (!win || win.isDestroyed()) return openWindow();
    if (win.isMinimized()) win.restore();
    if (loaded) runWaiting();
  }
  function runWaiting() {
    const shortcut = waiting;
    waiting = null;
    if (shortcut) getWindow().webContents.send("ui-shortcut", shortcut);
  }
  return {
    // The menu gets the keys when the window has no focus, and does not say that a key is held.
    fromMenu(shortcut, byKey) {
      const held = byKey && pressed.shortcut === shortcut && now() - pressed.at < HELD;
      if (byKey) pressed = { shortcut, at: now() };
      if (!held || repeats(shortcut)) run(shortcut);
    },
    // Holding a key down repeats only the commands made for it.
    fromKeys: (shortcut, held) => { if (!held || repeats(shortcut)) run(shortcut); },
    // A new or reloaded page starts with an empty workspace until it has read the file.
    pageStarted() { loaded = false; },
    // `opened` is false when the page could not read the workspace and says so in a dialog.
    pageReady(opened) {
      loaded = true;
      if (opened) runWaiting();
      else waiting = null;
    },
    get loaded() { return loaded; },
  };
}
module.exports = { createWindowCommands };
