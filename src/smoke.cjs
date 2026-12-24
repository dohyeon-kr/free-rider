// Invoked only by the macOS CI smoke-test flag; fixture never enters normal workspaces.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const folder=require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(),"free-rider-smoke-"));
// The checks press Korean labels, whatever the language of the computer.
require("node:fs").writeFileSync(path.join(folder,"preferences.json"),'{"language":"ko"}');
const workspacePath=path.join(folder,"workspace.enc");
let server, baseUrl, envPath, specPath, gitPath;
async function start() {
  gitPath=path.join(path.dirname(workspacePath),"repo");
  await fs.mkdir(gitPath);
  require("node:child_process").execFileSync("git",["init","-q",gitPath]);
  envPath=path.join(path.dirname(workspacePath),".env.dev");
  specPath=path.join(path.dirname(workspacePath),"openapi.json");
  await fs.writeFile(envPath,"BASE_URL=https://example.com\n");
  await fs.writeFile(specPath,JSON.stringify({openapi:"3.0.3",info:{title:"File fixture",version:"1"},paths:{"/file-test":{get:{summary:"File endpoint",responses:{"200":{description:"OK"}}}}}}));
  server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (require("./spec-auth-smoke.cjs").serve(req, res) || require("./request-screen-smoke.cjs").serve(req, res) || require("./daily-smoke.cjs").serve(req, res) || require("./concurrent-smoke.cjs").serve(req, res) || require("./window-smoke.cjs").serve(req, res) || require("./dialog-smoke.cjs").serve(req, res)) return;
    if (req.url === "/spec") return res.end(JSON.stringify({
      openapi:"3.0.3",info:{title:"Fixture",version:"1"},
      servers:[{url:"/api"}],paths:{"/review-test":{get:{summary:"Review fixture",responses:{"200":{description:"OK"}}}}}
    }));
    if (req.url === "/login") {
      res.setHeader("Set-Cookie", "smoke_session=active; Path=/; HttpOnly; SameSite=Lax");
      res.end('{"token":"test-token"}');
    }
    else {
      res.statusCode =
        req.headers.authorization === "Bearer test-token" &&
        req.headers["x-global"] === "active" &&
        String(req.headers.cookie || "").includes("smoke_session=active") ? 200 : 401;
      res.end(
        JSON.stringify({
          id: 1,
          name: "API developer",
          authorized: res.statusCode === 200,
        }),
      );
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = "http://127.0.0.1:" + server.address().port;
}
function fixture() {
  const req = (id, name, method, url, group, extra = {}) => ({
    id,
    name,
    method,
    url,
    group,
    query: [],
    headers: [],
    vars: [],
    body: "",
    manual: true,
    authConfig: { type: "inherit" },
    ...extra,
  });
  return {
    collections: [
      {
        id: "ci",
        version: 1,
        title: "Workspace API",
        description:
          "A collection for verifying local API collaboration workflows.",
        source: "",
        folders: [],
        vars: [],
        headers: [],
        authConfig: { type: "bearer", token: "{{token}}" },
        requests: [
          req("login", "Login", "POST", "{{baseUrl}}/login", "auth", {
            authConfig: { type: "none" },
            extract: { token: "token" },
          }),
          req("me", "Current user", "GET", "{{baseUrl}}/me", "users", { path: "/me" }),
          req(
            "list",
            "List notifications",
            "GET",
            "{{baseUrl}}/notifications",
            "notifications",
          ),
          req(
            "create",
            "Create notification",
            "POST",
            "{{baseUrl}}/notifications",
            "notifications",
          ),
          req(
            "settings",
            "User settings",
            "GET",
            "{{baseUrl}}/settings",
            "users/preferences",
          ),
        ],
        environments: [{ id: "local", name: "Local", values: { baseUrl } }],
      },
    ],
    activeCollection: "ci",
    tabs: [],
    activeTab: null,
    selectedEnvironments: {},
    layout: "vertical",
  };
}
// Git can still be writing here, so removal may fail with ENOTEMPTY. Every check
// has passed by then; a leftover temp folder must not fail the build. fs.rm's own
// maxRetries repeats at each folder level, so count the attempts here instead.
async function removeTemp(dir) {
  for (let attempt=1; ; attempt++) {
    try { return await fs.rm(dir,{recursive:true,force:true}); }
    catch (error) {
      if (attempt===5) return console.warn("[smoke] could not remove", dir, error.message);
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
}
async function run(win) {
  await fs.mkdir("test-results", { recursive: true });
  const js = async (code) => {
    try { return await win.webContents.executeJavaScript(code); }
    catch (error) { throw new Error("Renderer check failed: " + code + "\n" + error.message); }
  };
  await poll(() => js("Boolean(window.appReady)"));
  await js("window.appReady");
  await require("./mcp-smoke.cjs").notice({ js, poll, screenshot });
  // SMOKE_ONLY=daily runs one group of checks while working on it.
  if (process.env.SMOKE_ONLY) return require(`./${process.env.SMOKE_ONLY}-smoke.cjs`).run({ js, poll, win, baseUrl, screenshot, workspacePath });
  if(!await js(`!!document.querySelector("[data-view=overview]")&&document.querySelector("#activeTitle").textContent==="Workspace API"`))throw Error("Overview did not initialize");
  await js(`document.querySelector('#newCollection').click(); if (![...document.querySelectorAll('#dialogContent button')].some(b=>b.textContent==='OpenAPI로 시작하기')) throw new Error('OpenAPI collection start option missing'); document.querySelector('#dialogCancel').click()`);
  if (await js(`document.querySelector('#dialog').open`))
    throw Error("Empty collection name prevented cancellation");
  await js(`document.querySelector('#openCollection').click()`);
  if (!(await js(`document.querySelector('#collectionActions').matches(':popover-open') && !!document.querySelector('#importCollectionFile')`)))
    throw Error("Collection actions menu did not open");
  await js(`document.querySelector('#exportActiveCollection').click()`);
  if (!(await js(`document.querySelector('#dialog').open && document.querySelector('#dialogTitle').textContent === '컬렉션 내보내기' && !document.querySelector('#collectionActions').matches(':popover-open')`)))
    throw Error("Collection export menu action failed");
  await js(`document.querySelector('#dialogCancel').click()`);
  await js(`document.querySelector('#tree .tree-row .more').click()`);
  if (!(await js(`document.querySelector('#itemMenu')?.matches(':popover-open') && [...document.querySelectorAll('#itemMenu button')].some(b=>b.textContent==='컬렉션 삭제')`)))
    throw Error("Collection delete action missing");
  await js(`document.querySelector('#itemMenu').hidePopover()`);
  await js(`document.querySelector('#collectionHome').click(); [...document.querySelectorAll('.overview-item button')].find(b=>b.textContent==='Interceptors 설정').click(); const view=document.querySelector('[data-view=scripts]');view.querySelector('input[type=checkbox]').click();const before=view.querySelector('[aria-label="Before Request Interceptor"]');before.value='req.headers.set("X-Global", "active");ctx.log("collection-before");';before.dispatchEvent(new Event('input',{bubbles:true}));const after=view.querySelector('[aria-label="After Response Interceptor"]');after.value='ctx.log("collection-after");';after.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#collectionHome').click()`);
  await js(`document.querySelector('#collectionHome').click(); [...document.querySelectorAll('.overview-item button')].find(b=>b.textContent==='Interceptors 설정').click()`);
  await screenshot("scripts");
  await js(`document.querySelector('#collectionHome').click()`);
  await screenshot("collection");
  await js(`document.querySelector('#runnerButton').click(); document.querySelector('#addEndpoints').click()`);
  await js(`(() => { const search=document.querySelector('.ride-insert-palette input'); search.value='Login'; search.dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('.endpoint-insert-item')].find(b=>b.textContent.includes('Login')).click(); search.value='Current user'; search.dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('.endpoint-insert-item')].find(b=>b.textContent.includes('Current user')).click(); document.querySelector('#dialogConfirm').click(); })()`);
  await poll(() => js(`!document.querySelector('#dialog').open`));
  if ((await js(`document.querySelectorAll('[data-view=runner] .ride-step').length`)) !== 2)
    throw Error("Ride insert palette failed");
  await js(`document.querySelector('#runSelected').click()`);
  await poll(() => js(`document.querySelector('#status').textContent.includes('2/2 steps')`));
  await screenshot("runner");
  const statuses = await js(
    `[...document.querySelectorAll('[data-view=runner] .ride-step .result')].map(e=>e.textContent)`,
  );
  if (!statuses.every((s) => s.startsWith("PASS")))
    throw Error("Ride login chain failed: " + statuses);
  if (!(await js(`document.querySelector('.ride-summary')?.textContent.includes('PASS')`)))
    throw Error("Ride summary did not pass");
  if (!(await js(`document.querySelector('#networkButton')?.textContent.includes('2')`)))
    throw Error("Network history did not receive Ride requests");
  await js(`document.querySelector('#newRide').click(); const name=document.querySelector('#dialogName'); name.value='Notifications smoke'; name.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#dialogConfirm').click()`);
  await poll(() => js(`!document.querySelector('#dialog').open`));
  if ((await js(`document.querySelectorAll('#rideSelect option').length`)) !== 2)
    throw Error("Multiple Rides were not created");
  await js(`document.querySelector('#rideSelect').selectedIndex=0; document.querySelector('#rideSelect').dispatchEvent(new Event('change',{bubbles:true}))`);
  await js(`document.querySelector('#networkButton').click()`);
  if (!(await js(`!document.querySelector('#networkDrawer').hidden && document.querySelectorAll('#networkDrawer .network-entry').length >= 2`)))
    throw Error("Network panel did not render request history");
  await js(`[...document.querySelectorAll('#networkDrawer .network-detail-tabs button')].find(b=>b.textContent==='Cookies').click()`);
  if (!(await js(`document.querySelector('#networkDrawer').textContent.includes('smoke_session')`)))
    throw Error("Network panel did not expose Cookie Jar state");
  await screenshot("network");
  await js(`document.querySelector('#networkDrawer .network-close').click()`);
  await js(
    `[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes('Current user')).click()`,
  );
  await screenshot("request");
  await js(`document.querySelector('[data-tab="auth"]').click()`);
  if (!(await js(`!!document.querySelector('#authType')`)))
    throw Error("Auth editor missing");
  await js(`document.querySelector('#envButton').click()`);
  if (!(await js(`!!document.querySelector('[data-view="environments"]')`)))
    throw Error("Environments missing");
  await screenshot("environments");
  await js(
    `document.querySelector('#newRequest').click();document.querySelector('#dialogName').value='Unsaved request';document.querySelector('#dialogName').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#dialogConfirm').click()`,
  );
  if (
    !(await js(
      `!!document.querySelector('#requestUrl')&&!!document.querySelector('.dirty-dot')`,
    ))
  )
    throw Error("Request creation/dirty tracking failed");
  const curlCommand = `curl '${baseUrl}/me?empty=&a=1&a=2' -H 'Authorization: Bearer test-token' --json '{"hello":"world"}'`;
  await js(`(() => {
    const data = new DataTransfer();
    data.setData('text/plain', ${JSON.stringify(curlCommand)});
    document.querySelector('#requestUrl').dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
  })()`);
  if (!(await js(`document.querySelector('#requestUrl').value.endsWith('/me?empty=&a=1&a=2') && document.querySelector('#httpMethod').value === 'POST' && document.querySelector('.request-content textarea').value === '{"hello":"world"}'`)))
    throw Error('cURL paste did not populate request');
  await js(`document.querySelector('#sendRequest').click()`);
  await poll(() => js(`document.querySelector('#sendRequest')?.textContent === 'Send'`));
  if (!(await js(`document.querySelector('.response')?.textContent.includes('200') || document.querySelector('.response-pane')?.textContent.includes('200')`))) {
    // Check the visible response status without relying on panel layout.
    if (!(await js(`document.body.textContent.includes('200 OK')`))) throw Error('Imported cURL request failed');
  }
  const importedUrl = await js(`document.querySelector('#requestUrl').value`);
  await js(`(() => {
    const data = new DataTransfer(); data.setData('text/plain', "curl 'broken");
    document.querySelector('#requestUrl').dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
  })()`);
  if (await js(`document.querySelector('#requestUrl').value`) !== importedUrl)
    throw Error('Failed cURL import changed request');
  await js(`window.client['clear-tokens']()`);
  win.webContents.sendInputEvent({
    type: "keyDown",
    keyCode: "W",
    modifiers: ["meta"],
  });
  win.webContents.sendInputEvent({
    type: "keyUp",
    keyCode: "W",
    modifiers: ["meta"],
  });
  await poll(() => js(`document.querySelector('#dialog').open && !!document.querySelector('#discardRequest')`));
  await js(`document.querySelector('#dialogCancel').click()`);
  if (!(await js(`!!document.querySelector('#requestUrl')`))) throw Error("Cancel closed the request");
  await js(`document.querySelector('.work-tab.active .close').click(); document.querySelector('#discardRequest').click()`);
  await poll(() => js(`!document.querySelector('#requestUrl')`));
  await js(`[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes('Unsaved request')).click()`);
  if ((await js(`document.querySelector('#requestUrl').value`)) === importedUrl)
    throw Error("Discard retained draft changes");
  await js(`const url = document.querySelector('#requestUrl'); url.value = 'http://localhost:3456/saved'; url.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.work-tab.active .close').click(); document.querySelector('#dialogConfirm').click()`);
  await poll(() => js(`!document.querySelector('#dialog').open`));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'T', metaKey: true, shiftKey: true, bubbles: true, cancelable: true}))`);
  await poll(() => js(`!!document.querySelector('#requestUrl')`));
  if ((await js(`document.querySelector('#requestUrl').value`)) !== 'http://localhost:3456/saved')
    throw Error("Reopen closed tab did not restore the saved request");

  await js(`(() => { const url = document.querySelector('#requestUrl'); url.value = 'http://localhost:3456/edited'; url.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  win.webContents.sendInputEvent({
    type: "keyDown",
    keyCode: "Z",
    modifiers: ["meta"],
  });
  win.webContents.sendInputEvent({
    type: "keyUp",
    keyCode: "Z",
    modifiers: ["meta"],
  });
  await poll(() => js(`document.querySelector('#requestUrl').value === 'http://localhost:3456/saved'`));
  win.webContents.sendInputEvent({
    type: "keyDown",
    keyCode: "Z",
    modifiers: ["meta", "shift"],
  });
  win.webContents.sendInputEvent({
    type: "keyUp",
    keyCode: "Z",
    modifiers: ["meta", "shift"],
  });
  await poll(() => js(`document.querySelector('#requestUrl').value === 'http://localhost:3456/edited'`));

  win.webContents.reload();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if ((await js(`document.querySelector('#requestUrl')?.value`)) !== 'http://localhost:3456/edited')
    throw Error("Reloading dropped unsaved edits");

  await js(`document.querySelector("#collectionHome").click()`);
  await screenshot("collection");
  await js(`[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes('Unsaved request')).click(); const invalid = document.querySelector('#requestUrl'); invalid.value='/relative'; invalid.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#sendRequest').click()`);
  await poll(() => js(`!!document.querySelector('.response-failure')`));
  if (!(await js(`document.querySelector('.response-failure').textContent.includes('절대 주소')`)))
    throw Error("Response did not explain invalid URL");
  await js(`document.querySelector('.response-pane [data-tab="console"]').click()`);
  if (!(await js(`document.querySelector('.execution-log.error')?.textContent.includes('절대 주소')`)))
    throw Error("Console did not explain invalid URL");
  await js(`document.querySelector('#collectionHome').click(); [...document.querySelectorAll('.overview-item button')].find(b=>b.textContent==='명세 가져오기·동기화').click(); const source=document.querySelector('[placeholder="https://api.example.com/openapi.json"]'); source.value=${JSON.stringify(baseUrl + "/spec")}; source.dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('button')].find(b=>b.textContent.includes('명세 동기화')).click()`);
  await poll(() => js(`!!document.querySelector('#applySyncSelection')`));
  if (await js(`document.querySelector('#tree').textContent.includes('Review fixture')`)) throw Error("Preview modified collection");
  await js(`document.querySelector('.sync-change summary').click(); document.querySelector('#applySyncSelection').click()`);
  await poll(() => js(`document.querySelector('#tree').textContent.includes('Review fixture')`));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'S', metaKey: true, shiftKey: true, bubbles: true, cancelable: true}))`);
  await poll(() => js(`document.querySelector('#status').textContent.includes('워크스페이스를 저장')`));
  await js(`document.querySelector('#undoSync').click();document.querySelector('#dialogConfirm').click()`);
  await poll(() => js(`!document.querySelector('#dialog').open`));
  if(await js(`document.querySelector('#tree').textContent.includes('Review fixture')`))
    throw Error("Sync undo did not restore previous requests");
  await js(`document.querySelector('#envButton').click()`);
  await poll(()=>js(`(()=>{
    const view=document.querySelector('[data-view="environments"]');
    const button=document.querySelector('#connectEnvFile');
    const workspace=document.querySelector('.workspace');
    return !!view && !!button && button.getClientRects().length > 0 && !button.disabled && !workspace?.inert;
  })()`));
  const envStatus=await js(`document.querySelector('#status').textContent`);
  await js(`document.querySelector('#connectEnvFile').click()`);
  await poll(()=>js(`!!document.querySelector('[aria-label="환경 파일 내용"]') || document.querySelector('#status').textContent !== ${JSON.stringify(envStatus)}`));
  if(!(await js(`!!document.querySelector('[aria-label="환경 파일 내용"]')`)))
    throw Error("Environment file connection failed: "+await js(`document.querySelector('#status').textContent`));
  await js(`const editor=document.querySelector('[aria-label="환경 파일 내용"]');editor.value='BASE_URL=https://changed.example.com';editor.dispatchEvent(new Event('input',{bubbles:true}));[...document.querySelectorAll('button')].find(b=>b.textContent==='파일 저장').click()`);
  await poll(async()=> (await fs.readFile(envPath,"utf8")).includes("changed.example.com"));
  await screenshot("env-file");
  await js(`document.querySelector('#collectionHome').click(); [...document.querySelectorAll('.overview-item button')].find(b=>b.textContent==='명세 가져오기·동기화').click();[...document.querySelectorAll('button')].find(b=>b.textContent==='OpenAPI 파일 가져오기').click()`);
  await poll(()=>js(`!!document.querySelector('#reloadSpecFile')`));
  await js(`document.querySelector('#applySyncSelection').click()`);
  await poll(()=>js(`document.querySelector('#tree').textContent.includes('File endpoint')`));
  await fs.writeFile(specPath,JSON.stringify({openapi:"3.0.3",info:{title:"File fixture",version:"2"},paths:{"/file-test":{get:{summary:"File endpoint",parameters:[{name:"limit",in:"query",required:false,schema:{type:"integer"}}],responses:{"200":{description:"OK"}}}}}}));
  await js(`document.querySelector('#reloadSpecFile').click()`);
  await poll(()=>js(`document.querySelector('.sync-review')?.textContent.includes('limit')`));
  await js(`document.querySelector('.sync-change summary').click()`);
  await screenshot("sync");
  await js(`document.querySelector('#saveWorkspace').click()`);
  await poll(()=>js(`document.querySelector('#status').textContent.includes('워크스페이스를 저장')`));
  await new Promise(resolve=>{win.webContents.once("did-finish-load",resolve);win.webContents.reload();});
  await js("window.appReady");
  await js(`document.querySelector('#collectionHome').click(); [...document.querySelectorAll('.overview-item button')].find(b=>b.textContent==='Interceptors 설정').click()`);
  if(!(await js(`document.querySelector('[data-view=scripts] input[type=checkbox]').checked && document.querySelector('[aria-label="Before Request Interceptor"]').value.includes('X-Global')`)))
    throw Error("Collection interceptors were not restored from disk");
  await js(`document.querySelector('#runnerButton').click()`);
  if((await js(`document.querySelectorAll('#rideSelect option').length`))!==2)
    throw Error("Ride scenarios were not restored from disk");
  if((await js(`document.querySelectorAll('[data-view=runner] .ride-step').length`))!==2)
    throw Error("Ride steps were not restored from disk");
  await js(`document.querySelector('#gitButton').click();[...document.querySelectorAll('button')].find(b=>b.textContent==='저장소 폴더 열기').click()`);
  await poll(()=>js(`document.querySelector('[data-view=git]').textContent.includes('최근 컬렉션 커밋')`));
  await screenshot("git");
  await require("./request-screen-smoke.cjs").run({ js, poll, win, baseUrl });
  await require("./cache-smoke.cjs").run({ js, poll });
  await require("./pause-smoke.cjs").run({ win });
  await require("./daily-smoke.cjs").run({ js, poll, win, baseUrl, screenshot });
  await require("./concurrent-smoke.cjs").run({ js, poll, win, baseUrl, screenshot });
  await require("./language-smoke.cjs").run({ js, poll, screenshot });
  await require("./oauth-smoke.cjs").run({ js, poll, win, screenshot });
  await require("./git-create-smoke.cjs").run({ js, poll, win, gitPath });
  await require("./spec-auth-smoke.cjs").run({ js, poll, baseUrl, win });
  await require("./mcp-smoke.cjs").run({ js, poll, win, screenshot, workspacePath });
  await require("./dialog-smoke.cjs").run({ js, poll, win, baseUrl, workspacePath });
  // Last: it closes the window.
  await require("./window-smoke.cjs").run({ js, poll, win, baseUrl, workspacePath });
  server.close();
  await removeTemp(path.dirname(workspacePath));
  return "Native tabs, Network panel, Ride login chain with Cookie Jar, multiple scenarios, inherited auth, environments and IPC passed";
  async function screenshot(name) {
    await js(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    await new Promise(resolve=>setTimeout(resolve,250));
    await fs.writeFile(
      path.join("test-results", name + ".png"),
      (await win.webContents.capturePage()).toPNG(),
    );
  }
}
async function poll(fn) {
  const attempts = process.env.CI ? 300 : 100;
  for (let i = 0; i < attempts; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("UI test timed out");
}
module.exports = { chooseFile:options=>options.title==="환경 파일 연결"||options.filters?.[0]?.name==="Environment"?envPath:options.filters?.[0]?.name==="OpenAPI"?specPath:options.properties?.includes("openDirectory")?gitPath:null, start, fixture, run, workspacePath };
