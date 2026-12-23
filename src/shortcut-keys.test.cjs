"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolveShortcut, repeats, shortcutGroups, shortcutKeys, withKeys } = require("./shortcut-keys.mjs");

const press = (mac) => (key, modifiers = {}) => resolveShortcut({
  type: "keyDown", key, meta: mac, control: !mac, shift: false, alt: false, ...modifiers,
}, { mac });
const shortcut = press(true), elsewhere = press(false);

test("separates request save and full workspace save", () => {
  assert.equal(shortcut("s"), "save-request");
  assert.equal(shortcut("S", { shift: true }), "save-workspace");
  assert.equal(elsewhere("s"), "save-request");
  assert.equal(elsewhere("S", { shift: true }), "save-workspace");
});

test("supports browser-style tab shortcuts", () => {
  assert.equal(shortcut("t"), "new-request");
  assert.equal(shortcut("n"), "new-request");
  assert.equal(shortcut("T", { shift: true }), "restore-tab");
  assert.equal(shortcut("w"), "close-tab");
  assert.equal(shortcut(","), "settings");
  assert.equal(shortcut("1"), "select-tab-1");
  assert.equal(shortcut("9"), "select-tab-9");
  assert.equal(shortcut("tab", { meta: false, control: true }), "tab-next");
  assert.equal(shortcut("Tab", { meta: false, control: true, shift: true }), "tab-previous");
  assert.equal(shortcut("ArrowLeft", { alt: true }), "tab-previous");
  assert.equal(shortcut("ArrowRight", { alt: true }), "tab-next");
  assert.equal(shortcut("{", { shift: true, code: "BracketLeft" }), "tab-previous");
  assert.equal(shortcut("}", { shift: true, code: "BracketRight" }), "tab-next");
  assert.equal(shortcut("["), "move-tab-left");
  assert.equal(shortcut("]"), "move-tab-right");
});

test("uses the keys people know from other API apps", () => {
  assert.equal(shortcut("Enter"), "send-request");
  assert.equal(shortcut("."), "cancel-request");
  assert.equal(shortcut("k"), "quick-find");
  assert.equal(shortcut("p"), "quick-find");
  assert.equal(shortcut("l"), "focus-url");
  assert.equal(shortcut("d"), "duplicate-request");
  assert.equal(shortcut("R", { shift: true }), "rename-request");
  assert.equal(shortcut("F2", { meta: false }), "rename-request");
  assert.equal(shortcut("E", { shift: true }), "switch-environment");
  assert.equal(shortcut("f"), "find-response");
  assert.equal(shortcut("F", { shift: true }), "filter-requests");
  assert.equal(shortcut("\\"), "toggle-sidebar");
  assert.equal(shortcut("/"), "shortcuts");
});

test("numbers open the tabs of the request and of the response, also when Option types a symbol", () => {
  assert.equal(shortcut("¡", { alt: true, code: "Digit1" }), "request-tab-1");
  assert.equal(shortcut("§", { alt: true, code: "Digit6" }), "request-tab-6");
  assert.equal(shortcut("⁄", { alt: true, shift: true, code: "Digit1" }), "response-tab-1");
  assert.equal(shortcut("7", { alt: true }), null);
  assert.equal(elsewhere("2", { alt: true, code: "Digit2" }), "request-tab-2");
  assert.equal(elsewhere("#", { alt: true, shift: true, code: "Digit3" }), "response-tab-3");
});

test("works with a Korean keyboard, where the letter is not the one on the key", () => {
  assert.equal(shortcut("ㄴ", { code: "KeyS" }), "save-request");
  assert.equal(shortcut("ㅏ", { code: "KeyK" }), "quick-find");
  assert.equal(shortcut("ㅆ", { shift: true, code: "KeyT" }), "restore-tab");
  assert.equal(shortcut("Process", { code: "KeyL" }), "focus-url");
});

test("follows the printed letter on keyboards with another order", () => {
  // The key at the place of Q types "a" on a French keyboard.
  assert.equal(shortcut("w", { code: "KeyZ" }), "close-tab");
});

test("typing never runs a command", () => {
  const typed = { meta: false, control: false };
  for (const key of "abcdefghijklmnopqrstuvwxyz0123456789[]\\/.,ㅏㄴ가")
    for (const shift of [false, true])
      for (const alt of [false, true]) assert.equal(shortcut(key, { ...typed, shift, alt }), null, key);
  for (const key of ["Enter", "Tab", "Escape", "Backspace", "ArrowLeft", "Process", "Dead"])
    assert.equal(shortcut(key, typed), null, key);
  // The input method takes the key while a letter is being composed.
  assert.equal(shortcut("Process", { ...typed, code: "F2" }), null);
  // AltGr reaches the window as Ctrl+Alt.
  assert.equal(elsewhere("#", { alt: true, code: "Digit3" }), null);
  assert.equal(elsewhere("€", { alt: true, code: "KeyE" }), null);
});

test("on macOS, Ctrl keeps its text-editing keys", () => {
  for (const key of "abdefhklnoptvy") assert.equal(shortcut(key, { meta: false, control: true }), null, key);
  assert.equal(shortcut("k", { control: true }), null);
  assert.equal(elsewhere("k"), "quick-find");
});

test("leaves the keys macOS and text fields use alone", () => {
  const plain = ["q", "h", "m", "c", "v", "x", "a", "z", "r", "`", " "];
  for (const key of plain) assert.equal(shortcut(key), null, key);
  for (const key of ["q", "z", "3", "4", "5", "6", "/", "`"]) assert.equal(shortcut(key, { shift: true }), null, key);
  for (const key of ["h", "m", "d", "w", "Escape", " "]) assert.equal(shortcut(key, { alt: true }), null, key);
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Backspace"]) {
    assert.equal(shortcut(key), null, key);
    assert.equal(shortcut(key, { shift: true }), null, key);
    assert.equal(shortcut(key, { meta: false, alt: true }), null, key);
  }
});

test("ignores other modifiers and key-up events", () => {
  assert.equal(shortcut("w", { shift: true }), null);
  assert.equal(shortcut("w", { alt: true }), null);
  assert.equal(shortcut("z"), null); // Renderer handles request undo/redo.
  assert.equal(shortcut("s", { type: "keyUp" }), null);
  assert.equal(shortcut("t", { meta: false }), null);
  assert.equal(shortcut("Tab", { shift: true }), null);
  assert.equal(shortcut("Tab", { meta: false, control: true, alt: true }), null);
});

test("holding a key repeats moving, never sending or copying", () => {
  for (const command of ["tab-next", "tab-previous", "move-tab-left", "find-next"]) assert.equal(repeats(command), true, command);
  for (const command of ["send-request", "duplicate-request", "close-tab", "new-request", "save-request", "select-tab-1", "quick-find"])
    assert.equal(repeats(command), false, command);
});

test("one key never stands for two commands", () => {
  for (const mac of [true, false]) {
    const seen = new Map();
    for (const { id, keys } of shortcutGroups({ mac }).flatMap(({ items }) => items))
      for (const key of keys) {
        assert.equal(seen.get(key), undefined, `${key}: ${seen.get(key)} and ${id}`);
        seen.set(key, id);
      }
  }
});

test("names the keys as each system does", () => {
  assert.deepEqual(shortcutKeys("tab-next", { mac: true }), ["⌃Tab", "⇧⌘]", "⌥⌘→"]);
  assert.deepEqual(shortcutKeys("tab-next", { mac: false }), ["Ctrl+Tab", "Ctrl+Shift+]", "Ctrl+Alt+→"]);
  assert.deepEqual(shortcutKeys("select-tab", { mac: true }), ["⌘1–9"]);
  assert.deepEqual(shortcutKeys("response-tab", { mac: true, number: 4 }), ["⌥⇧⌘4"]);
  assert.equal(withKeys("Send", "send-request", { mac: true }), "Send · ⌘Enter");
});

test("no key is written by hand on the screen", () => {
  for (const file of ["index.html", "ui/app.js", "ui/response-find.js", "ui/response-compare.js", "english.mjs"]) {
    const text = readFileSync(`${__dirname}/${file}`, "utf8").replace(/\/\/.*|\/\*[^]*?\*\//g, "");
    assert.doesNotMatch(text, /["'`>][^"'`<\n]*[⌘⇧⌥⌃][^"'`<\n]*["'`<]/, file);
  }
});

test("every command does something in the window", () => {
  const app = readFileSync(`${__dirname}/ui/app.js`, "utf8");
  const { items } = { items: shortcutGroups({ mac: true }).flatMap((group) => group.items) };
  for (const { id } of items) if (!["undo", "redo"].includes(id))
    assert.match(app, new RegExp(`^  (?:"${id}"|${id.includes("-") ? "(?!)" : id}):|name === "${id}"`, "m"), id);
});

test("zooming stays with the system on keyboards where + and - sit elsewhere", () => {
  const mac = (input) => resolveShortcut({ type: "keyDown", meta: true, ...input }, { mac: true });
  for (const [where, input] of Object.entries({
    "German -": { key: "-", code: "Slash" }, "German +": { key: "+", code: "BracketRight" },
    "Spanish -": { key: "-", code: "Slash" }, "Italian +": { key: "+", code: "BracketRight" },
    "French -": { key: "-", code: "Digit6" }, "French =": { key: "=", code: "Equal" },
    "US -": { key: "-", code: "Minus" }, "US =": { key: "=", code: "Equal" },
  })) assert.equal(mac(input), null, where);
  // The place of the key still decides for letters of other alphabets, Shift and Option.
  assert.equal(mac({ key: "ㅏ", code: "KeyK" }), "quick-find");
  assert.equal(mac({ key: "ü", code: "BracketLeft" }), "move-tab-left");
  assert.equal(mac({ key: "&", code: "Digit1" }), "select-tab-1");
  assert.equal(mac({ key: "*", code: "BracketRight", shift: true }), "tab-next");
  assert.equal(mac({ key: "-", code: "Digit6", alt: true }), "request-tab-6");
});
