const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const { Menu, safeStorage } = require("electron");
const { WorkspaceStore } = require("./modules/workspace/index.cjs");

// Runs only from smoke.cjs.
// On from the first launch, and it says so once. Checked before anything else,
// because the note is gone after the page loads again.
async function notice({ js, poll, screenshot }) {
  await poll(() => js(`document.querySelector('#mcpButton').textContent==='MCP 켜짐' && !!document.querySelector('#mcpNotice')`))
    .catch(() => { throw Error("The first launch did not say that MCP is on"); });
  await screenshot("mcp-notice");
  await js(`document.querySelector('#mcpNotice .quiet').click()`);
  if (await js(`!!document.querySelector('#mcpNotice') || window.client["mcp-state"]().then(({notice})=>notice)`))
    throw Error("The note about MCP stays after it was closed");
}

// Node's own client, because it can send the Host and Origin a web page would.
function connect(url) {
  const post = (message, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request(url, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "claude-code/1.0", ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => text += chunk).on("end", () => resolve({ status: response.statusCode, text }));
    });
    request.on("error", reject);
    request.end(JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }));
  });
  const tool = async (name, args = {}) => {
    const { result } = JSON.parse((await post({ method: "tools/call", params: { name, arguments: args } })).text);
    const { text } = result.content[0];
    return result.isError ? { error: text } : JSON.parse(text);
  };
  return { post, tool };
}

// Where MCP meets the shortcuts, the menu, quick find, a slow save and comparing
// with another environment.
async function overlap({ js, poll, win, workspacePath, tool, read, until, click, collectionId }) {
  const mod = process.platform === "darwin" ? "meta" : "control";
  const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
  const key = async (keyCode, ...modifiers) => {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode, modifiers });
    if (!modifiers.includes("isAutoRepeat")) win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await wait(30);
  };
  const stored = async () => JSON.parse(safeStorage.decryptString(await fs.readFile(workspacePath)));
  const names = async () => (await stored()).collections.find(({ id }) => id === collectionId).requests.map((item) => item.name);
  const inTree = (name) => `all('#tree .tree-label').some(node=>node.textContent.includes(${JSON.stringify(name)}))`;
  const pick = (name) => js(`[...document.querySelectorAll('#tree .tree-label')].find(node=>node.textContent.includes(${JSON.stringify(name)})).click()`);
  const asked = () => until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  const ask = () => tool("delete_item", { collectionId, type: "request", id: "me" });

  // Quick find opens the MCP screen.
  await key("K", mod);
  await until(`$('#quickFind')?.open && document.activeElement.matches('#quickFind input')`);
  await win.webContents.insertText("mcp");
  await until(`$('#quickFind [aria-selected=true]')?.textContent.includes('MCP 열기')`);
  await key("Enter");
  await until(`!$('#quickFind').open && $('#dialog').open && !!$('#mcpDialog')`);
  await js(`document.querySelector('#dialog').close()`);

  // The question comes while a key is held down in quick find. It is on top, starts
  // on "Refuse", and the held key does not answer it.
  await key("K", mod);
  await until(`$('#quickFind').open`);
  let waiting = ask();
  await asked();
  for (let time = 0; time < 5; time++) await key("Enter", "isAutoRepeat");
  await key(" ", "isAutoRepeat");
  assert.deepEqual(await read(`[$('#mcpApproval')?.open, document.activeElement.id]`), [true, "mcpRefuse"]);

  // Nothing of the menu or the keyboard gets behind it.
  const screen = () => read(`JSON.stringify([all('dialog[open]').map(({id})=>id), all('.work-tab').map(({textContent})=>textContent), $('.work-tab.active')?.textContent, $('#requestUrl')?.value ?? $('#requestUrl')?.textContent, $('.workspace').className, $('#networkDrawer').textContent])`);
  const menu = process.platform === "darwin" ? Menu.getApplicationMenu() : Menu.buildFromTemplate(require("./main.cjs").menu());
  const commands = menu.items.flatMap(({ submenu }) => submenu.items).filter(({ accelerator, role }) => accelerator && !role);
  assert.ok(commands.length > 15);
  const [before, file, sent] = [await screen(), await fs.readFile(workspacePath), (await tool("list_network_history")).length];
  for (const item of commands) item.click();
  for (const { accelerator } of commands) {
    const [keyCode, ...more] = accelerator.split("+").reverse();
    await key(keyCode, mod, ...more.filter((name) => name === "Shift").map(() => "shift"));
  }
  await key("F", mod);
  // Sent straight to the page, where nothing of the app stops it first.
  assert.equal(await read(`$('#mcpRefuse').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}))`), false);
  await wait(300);
  assert.equal(await screen(), before);
  assert.ok(file.equals(await fs.readFile(workspacePath)), "nothing was saved behind the question");
  assert.equal((await tool("list_network_history")).length, sent);
  // Pressing Enter anew answers no.
  await until(`document.activeElement.id==='mcpRefuse'`);
  await key("Enter");
  assert.match((await waiting).error, /refused/i);
  await until(`!$('#mcpApproval') && $('#quickFind').open`);
  await js(`document.querySelector('#quickFind').close()`);

  // An agent saves while the page is saving slowly, and a copy waits for that save.
  // Edits that are not in the file yet turn the agent away; otherwise all three stay.
  await pick("first");
  const tabs = await read(`all('.work-tab').length`);
  const { save } = WorkspaceStore.prototype;
  WorkspaceStore.prototype.save = async function (...args) {
    if (this.filename === workspacePath) await wait(400);
    return save.apply(this, args);
  };
  try {
    await js(`{ const node=document.querySelector('#requestUrl'); node.focus(); node.value='{{baseUrl}}/me?slow=1'; node.dispatchEvent(new Event('input',{bubbles:true})); }`);
    await click("#saveWorkspace");
    await until(`$('.workspace').inert`);
    const during = () => tool("set_request", { collectionId, name: "During a slow save", url: "{{baseUrl}}/w", authConfig: { type: "none" } });
    assert.match((await during()).error, /unsaved changes/);
    await until(`!$('.workspace').inert`);
    assert.ok((await stored()).collections.some(({ requests }) => requests.some(({ url }) => url === "{{baseUrl}}/me?slow=1")));
    await click("#saveWorkspace");
    await until(`$('.workspace').inert`);
    const saving = during();
    await key("D", mod);
    assert.equal(await read(`all('.work-tab').length`), tabs, "copying waits for the save");
    const { error } = await saving;
    assert.equal(error, undefined);
    await until(`!$('.workspace').inert && all('.work-tab').length===${tabs + 1} && ${inTree("During a slow save")}`);
    await click("#saveWorkspace");
    await poll(async () => { const all = await names(); return all.includes("During a slow save") && all.filter((name) => /^first/.test(name || "")).length === 2; });
  } finally { WorkspaceStore.prototype.save = save; }
  await until(`!$('.workspace').inert`);

  // An agent makes an environment that leads elsewhere. Sending there to compare is
  // asked about, and refusing neither sends nor compares.
  const received = [];
  const other = http.createServer((req, res) => { received.push(req.url); res.end(`{"from":"other"}`); });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  try {
    const address = `http://127.0.0.1:${other.address().port}`;
    const made = await tool("set_environment", { collectionId, name: "Elsewhere", variables: [{ name: "baseUrl", value: address }] });
    assert.equal(made.error, undefined);
    await until(`[...$('#environmentSelect').options].some(({text})=>text==='Elsewhere')`);
    await pick("During a slow save");
    const environment = await read(`$('#environmentSelect').value`);
    const send = async () => {
      await click("#sendRequest");
      await until(`$('#sendRequest').textContent==='Send' && !!$('.response-pane [data-tab=compare]')`);
    };
    await send();
    const elsewhere = async () => {
      await click(".response-pane [data-tab=compare]");
      await click(".compare-send");
      await js(`[...document.querySelectorAll('.menu button')].find(node=>node.textContent.trim()==='Elsewhere').click()`);
      await asked();
      assert.equal(await read(`$('#mcpApprovalAddress').textContent`), address);
      assert.equal(await read(`$('#mcpApproval').textContent.includes('전에 쓰던 주소')`), false);
    };
    await elsewhere();
    await click("#mcpRefuse");
    await until(`!$('#mcpApproval') && $('#sendRequest').textContent==='Send'`);
    await wait(200);
    assert.deepEqual(received, []);
    assert.equal(await read(`!!$('.compare-summary')`), false);
    await elsewhere();
    await click("#mcpAllow");
    await until(`!!$('.compare-summary')`);
    assert.deepEqual(received, ["/w"]);
    // The environment in use stayed, and its server is still a known one for both.
    assert.equal(await read(`$('#environmentSelect').value`), environment);
    await send();
    assert.equal(await read(`!!$('#mcpApproval')`), false);
    const { collections: [col] } = await stored();
    const { id } = col.requests.find(({ name }) => name === "During a slow save");
    const { environment: shown } = await tool("get_last_response", { collectionId, requestId: id });
    assert.notEqual(shown, "Elsewhere");
    assert.equal((await tool("send_request", { collectionId, requestId: id })).error, undefined);
    assert.deepEqual(received, ["/w"]);
  } finally { other.close(); other.closeAllConnections(); }
}

// The MCP screen, and an agent that changes, asks, is refused and is undone
// while the window stays open.
async function run({ js, poll, win, screenshot, workspacePath }) {
  const state = () => js(`window.client["mcp-state"]()`);
  const read = (expression) => js(`(()=>{ const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)]; return ${expression}; })()`);
  const until = (expression) => poll(() => read(expression)).catch(() => { throw Error("never true: " + expression); });
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);

  await until(`$('#mcpButton').textContent==='MCP 켜짐'`);
  const { url } = await state();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  const { post, tool } = connect(url);

  await click("#mcpButton");
  await until(`$('#dialog').open && !!$('#mcpDialog')`);
  assert.equal(await read(`$('#mcpEnabled').checked`), true);
  for (const id of ["codex", "cursor", "vscode", "other", "claude"]) {
    await click(`[data-client=${id}]`);
    assert.equal(await read(`$('#mcpConnect pre').textContent.includes(${JSON.stringify(url)}) && $('[data-client=${id}]').classList.contains('active')`), true, id);
  }

  // A web page is refused whatever it sends.
  for (const headers of [{ Origin: "https://example.com" }, { Origin: "http://localhost:3000" }, { Origin: "null" }, { Host: "example.com" }])
    assert.equal((await post({ method: "tools/list" }, headers)).status, 403, JSON.stringify(headers));

  // What an agent makes shows up in the open window.
  await js(`document.querySelector('#dialog').close(); document.querySelector('#saveWorkspace').click()`);
  await js(`window.stillTheSamePage=true`);
  const { collections } = await tool("list_collections");
  const { id: collectionId } = collections ? collections[0] : (await tool("list_collections"))[0];
  const made = await tool("set_request", { collectionId, name: "Made by an agent", url: "{{baseUrl}}/me" });
  assert.equal(made.error, undefined);
  await until(`all('#tree .tree-label').some(node=>node.textContent.includes('Made by an agent'))`);

  const alone = await tool("set_request", { collectionId, name: "Left alone", url: "{{baseUrl}}/alone", body: "{}" });
  assert.equal(alone.error, undefined);

  // Typing at different moments of an agent's save: the typing and what the
  // agent made both stay, on screen and in the file after "Save all".
  await js(`[...document.querySelectorAll('#tree .tree-label')].find(node=>node.textContent.includes('Made by an agent')).click()`);
  const typed = `($('#requestUrl')?.value ?? $('#requestUrl')?.textContent ?? '')`;
  for (let round = 0; round < 12; round += 1) {
    await until(`${typed}.includes('/me')`);
    await js(`document.querySelector('#requestUrl').focus()`);
    const name = `During typing ${round}`, mark = `T${round}E`;
    const saving = tool("set_request", { collectionId, name, url: "{{baseUrl}}/w" });
    await new Promise((resolve) => setTimeout(resolve, round * 2));
    for (const letter of mark) win.webContents.sendInputEvent({ type: "char", keyCode: letter });
    // Refused when the typing came first, which is fine: then nothing was promised.
    const { error } = await saving;
    if (error) assert.match(error, /unsaved|Save/i);
    await until(`${typed}.includes('${mark}')`);
    await click("#saveWorkspace");
    await poll(() => js(`window.client["workspace-load"]({peek:true}).then(({collections:[{requests}]})=>
      requests.some(({url})=>url.includes('${mark}')) && (${!!error} || requests.some(({name})=>name===${JSON.stringify(name)})))`))
      .catch(() => { throw Error(`Lost in round ${round}`); });
    await until(`${typed}.includes('${mark}') && (${!!error} || all('#tree .tree-label').some(node=>node.textContent.includes('${name}')))`);
  }

  // Saving everything does not make the agent's work the person's. Typing in it does.
  assert.equal((await tool("set_request", { collectionId, requestId: alone.id, body: '{"by":"agent"}' })).error, undefined);
  let waiting = tool("set_request", { collectionId, requestId: made.id, url: "{{baseUrl}}/me" });
  await until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  await click("#mcpRefuse");
  assert.match((await waiting).error, /refused/i);
  await until(`!$('#mcpApproval')`);

  // Changing what the person made waits for them. Refusing keeps it.
  const change = (name) => tool("set_request", { collectionId, requestId: "me", name, url: "{{baseUrl}}/me?by=" + name });
  waiting = change("first");
  await until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  await screenshot("mcp-approval");
  // A shortcut must not reach the request behind the question.
  const sent = (await tool("list_network_history")).length;
  for (const modifiers of [["control"], ["meta"]]) {
    await js(`document.querySelector('#mcpApprovalTitle').tabIndex=-1; document.querySelector('#mcpApprovalTitle').focus()`);
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter", modifiers });
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await tool("list_network_history")).length, sent);
  assert.equal(await read(`$('#mcpApproval')?.open`), true);
  await click("#mcpRefuse");
  assert.match((await waiting).error, /refused/i);
  await until(`!$('#mcpApproval')`);

  waiting = change("first");
  await until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  await click("#mcpRemember");
  await click("#mcpAllow");
  await until(`!$('#mcpApproval')`);
  assert.equal((await waiting).error, undefined);
  await until(`all('#tree .tree-label').some(node=>node.textContent.includes('first'))`);
  assert.equal((await change("second")).error, undefined); // Not asked again.

  // Deleting is asked every time and cannot be remembered.
  waiting = tool("delete_item", { collectionId, type: "request", id: "me" });
  await until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  assert.equal(await read(`$('#mcpRemember')`), null);
  await click("#mcpRefuse");
  assert.match((await waiting).error, /refused/i);
  await until(`!$('#mcpApproval')`);

  // The list says what happened, and a change can be taken back.
  await click("#mcpButton");
  await until(`all('#mcpActivity li').length > 3 && !!$('[data-undo]')`);
  assert.equal(await read(`!!$('#mcpForget')`), true);
  const [width, height] = win.getContentSize();
  for (const size of [1440, 900]) {
    win.setContentSize(size, 800);
    await js(`new Promise(resolve=>setTimeout(resolve,150))`);
    assert.equal(await read(`$('#dialog').scrollWidth <= $('#dialog').clientWidth && document.documentElement.scrollWidth <= innerWidth`), true, `wider than ${size}`);
    await screenshot(`mcp-${size}`);
  }
  win.setContentSize(width, height);
  await click("[data-undo]");
  await until(`all('#tree .tree-label').some(node=>node.textContent.includes('first'))`);
  assert.equal(await js(`window.stillTheSamePage===true`), true); // The page was never reloaded.

  await js(`document.querySelector('#dialog').close()`);
  await overlap({ js, poll, win, workspacePath, tool, read, until, click, collectionId });
  await click("#mcpButton");
  await until(`$('#dialog').open && !!$('#mcpDialog')`);

  // A very long name does not push the address or the buttons out of sight.
  const long = await tool("set_request", { collectionId, name: "N".repeat(6000), url: "{{baseUrl}}/long", authConfig: { type: "none" } });
  waiting = tool("send_request", { collectionId, requestId: long.id, overrides: { url: "http://new-server.example/" } });
  await until(`$('#mcpApproval')?.open && !$('#mcpAllow').disabled`);
  assert.equal(await read(`$('#mcpApprovalAddress').textContent`), "http://new-server.example");
  assert.equal(await read(`['#mcpApprovalAddress','#mcpAllow'].every(id=>{const box=$(id).getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight&&box.height>0;})`), true);
  await screenshot("mcp-approval-address");
  await click("#mcpRefuse");
  assert.match((await waiting).error, /refused/i);
  await until(`!$('#mcpApproval')`);

  // Off closes the door at once; on opens it again.
  waiting = tool("delete_item", { collectionId, type: "request", id: "me" }).catch((error) => ({ error: error.message }));
  await until(`$('#mcpApproval')?.open`);
  await click("#mcpEnabled");
  await until(`$('#mcpButton').textContent==='MCP 꺼짐'`);
  assert.ok((await waiting).error);
  await until(`!$('#mcpApproval')`); // The question goes with it.
  // A connection that was still open gets 503, a new one is not accepted.
  assert.equal(await post({ method: "tools/list" }).then(({ status }) => status, () => 503), 503);
  assert.equal((await state()).enabled, false);
  await click("#mcpEnabled");
  await until(`$('#mcpButton').textContent==='MCP 켜짐'`);
  await js(`document.querySelector('#dialog').close()`);
}
module.exports = { notice, run, connect };
