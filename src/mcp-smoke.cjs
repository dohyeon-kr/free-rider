const assert = require("node:assert/strict");
const http = require("node:http");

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

// The MCP screen, and an agent that changes, asks, is refused and is undone
// while the window stays open.
async function run({ js, poll, win, screenshot }) {
  const state = () => js(`window.client["mcp-state"]()`);
  const read = (expression) => js(`(()=>{ const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)]; return ${expression}; })()`);
  const until = (expression) => poll(() => read(expression)).catch(() => { throw Error("never true: " + expression); });
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);

  await until(`$('#mcpButton').textContent==='MCP 켜짐'`);
  const { url } = await state();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  // Node's own client, because it can send the Host and Origin a web page would.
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

  // Changing what the person made waits for them. Refusing keeps it.
  const change = (name) => tool("set_request", { collectionId, requestId: "me", name, url: "{{baseUrl}}/me?by=" + name });
  let waiting = change("first");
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
  await click("#mcpEnabled");
  await until(`$('#mcpButton').textContent==='MCP 꺼짐'`);
  await assert.rejects(post({ method: "tools/list" }));
  assert.equal((await state()).enabled, false);
  await click("#mcpEnabled");
  await until(`$('#mcpButton').textContent==='MCP 켜짐'`);
  await js(`document.querySelector('#dialog').close()`);
}
module.exports = { notice, run };
