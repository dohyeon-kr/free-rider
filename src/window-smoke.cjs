const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { BrowserWindow, Menu, safeStorage } = require("electron");
const { connect } = require("./mcp-smoke.cjs");
const { WorkspaceStore } = require("./modules/workspace/index.cjs");

// Runs only from smoke.cjs: a large workspace whose window is closed, still loading or
// saving while commands arrive from the menu and the keyboard.
const REQUESTS = 2_003;
const received = [];
function serve(req, res) {
  if (!req.url.includes("/window/")) return false;
  received.push(`${req.method} ${req.url}`);
  res.end("{}");
  return true;
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run({ js, poll, win, baseUrl, workspacePath }) {
  const row = (key) => ({ key, value: "value-".repeat(40), enabled: true });
  const request = (index) => ({
    id: "r" + index, name: "Request " + index, method: index ? "GET" : "POST", url: `{{baseUrl}}/window/${index}`, group: "",
    query: [], headers: ["a", "b", "c", "d"].map((name) => row("X-" + name)), vars: [], body: "text ".repeat(500), manual: true, authConfig: { type: "none" },
  });
  const workspace = {
    collections: [{
      id: "large", version: 3, title: "Large", description: "", source: "", folders: [], vars: [], headers: [], authConfig: { type: "none" },
      requests: Array.from({ length: REQUESTS }, (_, index) => request(index)), environments: [{ id: "local", name: "Local", values: { baseUrl } }],
    }],
    activeCollection: "large", tabs: [{ cid: "large", kind: "request", id: "r0" }], activeTab: "large|request|r0", selectedEnvironments: {}, layout: "vertical",
  };
  // Reading and saving take longer than on a slow computer, so nothing here is a lucky moment.
  const { load, save } = WorkspaceStore.prototype;
  let slowLoad = 0, slowSave = 0;
  const large = (store) => store.filename === workspacePath;
  WorkspaceStore.prototype.load = async function (...args) {
    const value = await load.apply(this, args);
    if (large(this)) await wait(slowLoad);
    return value;
  };
  WorkspaceStore.prototype.save = async function (...args) {
    if (large(this)) await wait(slowSave);
    return save.apply(this, args);
  };
  const stored = async (name = workspacePath) => JSON.parse(safeStorage.decryptString(await fs.readFile(name)));
  // Without a window the app would quit where there is no menu bar.
  const spare = new BrowserWindow({ show: false });
  let page = win;
  const on = (code) => page.webContents.executeJavaScript(code);
  const until = (code) => poll(() => on(code)).catch(() => { throw Error("never true: " + code); });
  const reopened = async () => {
    await poll(() => BrowserWindow.getAllWindows().some((item) => item !== spare));
    page = BrowserWindow.getAllWindows().find((item) => item !== spare);
    await until("Boolean(window.appReady)");
  };
  const close = async () => {
    const closed = new Promise((resolve) => page.once("closed", resolve));
    page.close();
    await closed;
  };
  // The menu itself on macOS; elsewhere the same items, which no menu bar shows.
  const menu = process.platform === "darwin" ? Menu.getApplicationMenu() : Menu.buildFromTemplate(require("./main.cjs").menu());
  const items = new Map(menu.items.flatMap(({ submenu }) => submenu.items).filter(({ accelerator, role }) => accelerator && !role).map((item) => [item.accelerator, item]));
  const choose = (accelerator) => items.get(accelerator).click();
  const OPENS = ["Command+N", "Command+Shift+N", "Command+O", "Command+K", "Command+Shift+F", "Command+Shift+E", "Command+E", "Command+,", "Command+/"];
  const changing = [...items.keys()].filter((accelerator) => !OPENS.includes(accelerator));
  assert.ok(["Command+S", "Command+Shift+S", "Command+Enter", "Command+D", "Command+W"].every((accelerator) => changing.includes(accelerator)));
  assert.deepEqual(OPENS.filter((accelerator) => !items.has(accelerator)), []);

  await js(`window.client['workspace-save'](${JSON.stringify(workspace)})`);
  await js(`window.client['set-dirty'](false)`);
  try {
    // A closed window, and a new one that is still reading 2,003 requests.
    await close();
    const before = await fs.readFile(workspacePath);
    slowLoad = 400;
    for (const accelerator of changing) choose(accelerator);
    await reopened();
    for (const accelerator of changing) choose(accelerator);
    for (const id of ["saveWorkspace", "newRequest"]) {
      const { x, y } = await on(`(({x,y,width,height})=>({x:Math.round(x+width/2),y:Math.round(y+height/2)}))(document.getElementById('${id}').getBoundingClientRect())`);
      for (const type of ["mouseDown", "mouseUp"]) page.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
    }
    await on(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'d',ctrlKey:true,metaKey:true,bubbles:true}))`);
    const refused = await on(`window.client['workspace-save']({collections:[]}).then(()=>'saved',error=>error.message)`);
    assert.match(refused, /아직 불러오지 않아서/);
    await on("window.appReady");
    await wait(300);
    assert.equal(await on(`document.querySelectorAll('.work-tab').length`), 1);
    assert.equal(await on(`!!document.querySelector('dialog[open]')`), false);
    assert.deepEqual(received, []);
    assert.ok(before.equals(await fs.readFile(workspacePath)), "the stored workspace was not touched");

    // What only opens something still works, once everything is there.
    await close();
    choose("Command+N");
    await reopened();
    await until(`document.querySelector('#dialog').open && !!document.querySelector('#dialogName')`);
    assert.equal(await on(`document.querySelector('#activeTitle').textContent`), "Large");
    await on(`document.querySelector('#dialog').close()`);

    // Reloading starts over: nothing is taken until the page has read the file again.
    const loading = new Promise((resolve) => page.webContents.once("did-finish-load", resolve));
    page.webContents.reload();
    await loading;
    for (const accelerator of changing) choose(accelerator);
    await until("Boolean(window.appReady)");
    await on("window.appReady");
    await wait(100);
    assert.deepEqual(received, []);
    assert.ok(before.equals(await fs.readFile(workspacePath)));
    slowLoad = 0;

    // The same command by menu and by key: the window in view does it once.
    choose("Command+Enter");
    await poll(() => received.length > 0);
    await wait(200);
    assert.deepEqual(received, ["POST /window/0"]);

    // Copying right after saving: the copy is whole, and counts as unsaved until it is saved.
    slowSave = 300;
    const copies = async () => (await stored()).collections[0].requests.filter(({ name }) => /^Request 0 \(\d\)$/.test(name || ""));
    const settled = (text) => until(`!document.querySelector('.workspace').inert && document.querySelector('#status').textContent.includes(${JSON.stringify(text)})`);
    choose("Command+S");
    await wait(50);
    choose("Command+D");
    await wait(80);
    assert.deepEqual(await on(`[document.querySelector('.workspace').inert, document.querySelectorAll('.work-tab').length]`), [true, 1], "copying waits for the save");
    await until(`document.querySelectorAll('.work-tab').length===2`);
    assert.equal((await copies()).length, 0);
    assert.equal(await on(`(()=>{ const event=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(event); return event.defaultPrevented; })()`), true, "reloading asks first");
    choose("Command+Shift+S");
    choose("Command+D");
    await until(`document.querySelectorAll('.work-tab').length===3`);
    choose("Command+Shift+S");
    await settled("워크스페이스를 저장했습니다");
    await poll(async () => (await copies()).length === 2);
    const { requests } = (await stored()).collections[0];
    assert.equal(requests.length, REQUESTS + 2);
    assert.ok(requests.every(({ id, name, url, method }) => id && name && url && method), "no request was emptied");
    // Undoing during a save waits as well, so the file and the screen agree.
    await on(`{ const url=document.querySelector('#requestUrl'); url.focus(); url.value='{{baseUrl}}/window/edited'; url.dispatchEvent(new Event('input',{bubbles:true})); }`);
    choose("Command+S");
    await on(`document.querySelector('#requestUrl').dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}))`);
    await until(`document.querySelector('#requestUrl').value.endsWith('/window/0')`);
    assert.equal((await copies()).at(-1).url, "{{baseUrl}}/window/edited");
    assert.equal(await on(`!!document.querySelector('.work-tab.active .dirty-dot')`), true, "the undone edit is not saved yet");
    choose("Command+S");
    await until(`!document.querySelector('.work-tab.active .dirty-dot')`);
    // The file before the last save is kept, encrypted.
    assert.equal((await stored(workspacePath + ".bak")).collections[0].requests.at(-1).url, "{{baseUrl}}/window/edited");
    // An agent's save reads the file itself, so it may come while the page is loading. The
    // page's own save may not, and the file before the agent's is kept as well.
    slowSave = 0;
    slowLoad = 400;
    const again = new Promise((resolve) => page.webContents.once("did-finish-load", resolve));
    page.webContents.reload();
    await again;
    const { url } = await on(`window.client['mcp-state']()`);
    const made = connect(url).tool("set_request", { collectionId: "large", name: "Made while loading", url: "{{baseUrl}}/window/made" });
    const late = await on(`window.client['workspace-save']({collections:[]}).then(()=>'saved',error=>error.message)`);
    assert.match(late, /아직 불러오지 않아서/);
    assert.equal((await made).error, undefined);
    await until("Boolean(window.appReady)");
    await on("window.appReady");
    const has = (value) => value.collections[0].requests.some(({ name }) => name === "Made while loading");
    assert.deepEqual([has(await stored()), has(await stored(workspacePath + ".bak"))], [true, false]);
    assert.equal((await stored()).collections[0].requests.length, REQUESTS + 3);
    choose("Command+S");
    await settled("저장했습니다");
    assert.equal(has(await stored()), true, "the page took it over before saving");
    console.log(`[smoke] ${REQUESTS} requests: ${changing.length} commands held back while the window was closed or loading`);
  } finally {
    Object.assign(WorkspaceStore.prototype, { load, save });
    spare.destroy();
  }
}
module.exports = { serve, run };
