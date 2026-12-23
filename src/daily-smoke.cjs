const assert = require("node:assert/strict");

// Runs only from smoke.cjs: comparing responses, quick find and the shortcuts,
// pressed as keys the way a person does.
let sent = 0;
const received = [];
// 10 MB where each answer differs in one value and puts its keys in another order.
const BIG = 68_000;
function big() {
  const turn = sent % 2;
  const rows = Array.from({ length: BIG }, (_, at) => {
    const total = turn && at === BIG - 7 ? 999_999 : at;
    const text = "x".repeat(110) + at;
    return turn ? { text, total, id: at } : { id: at, total, text };
  });
  return JSON.stringify({ rows });
}
function serve(req, res) {
  const url = req.url.split("?")[0];
  if (!url.includes("/daily/")) return false;
  sent++;
  received.push(`${req.method} ${url}`);
  res.sendDate = false;
  const staging = url.startsWith("/staging/");
  res.setHeader("X-Request-Id", `request-${sent}-abcdef0123456789`);
  if (url.endsWith("/big")) { res.write(" "); res.end(big()); }
  else if (url.endsWith("/slow")) setTimeout(() => res.end("{}"), 20_000).unref();
  else {
    if (staging) res.statusCode = 201;
    const user = { createdAt: new Date(1_700_000_000_000 + sent * 60_000).toISOString(), plan: staging ? "pro" : "free", name: "Rider" };
    res.write(" "); // Without a Content-Length, which differs with the body.
    res.end(JSON.stringify(staging ? user : Object.fromEntries(Object.entries(user).reverse())));
  }
  return true;
}

async function run({ js, poll, win, baseUrl, screenshot }) {
  const mod = process.platform === "darwin" ? "meta" : "control";
  const pause = (ms = 80) => js(`new Promise(resolve=>setTimeout(resolve,${ms}))`);
  const press = async (keyCode, ...modifiers) => {
    for (const type of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers });
    await pause();
  };
  const shortcut = (keyCode, ...more) => press(keyCode, mod, ...more);
  const write = async (text) => { await win.webContents.insertText(text); await pause(); };
  const read = (expression) => js(`(()=>{ const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)]; return ${expression}; })()`);
  const until = (expression) => poll(() => read(expression)).catch(() => { throw Error("never true: " + expression); });
  const closeDialog = async () => { await js(`document.querySelector('#dialog').close()`); };
  const problems = [];
  const check = async (name, test) => {
    try { await test(); }
    catch (error) { problems.push(`${name}: ${error.stack}`); await screenshot("daily-" + name.replace(/\W+/g, "-")).catch(() => {}); }
    await js(`document.querySelectorAll(':popover-open').forEach(node=>node.hidePopover()); document.querySelectorAll('dialog[open]').forEach(node=>node.close())`);
  };
  const type = (selector, value) => js(`{ const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('input',{bubbles:true})); }`);
  const newRequest = async (name, url, verb) => {
    await shortcut("N");
    await until(`$('#dialog').open`);
    await type("#dialogName", name);
    await js(`document.querySelector('#dialogConfirm').click()`);
    await until(`!$('#dialog').open && $('.work-tab.active .label').textContent===${JSON.stringify(name)}`);
    await js(`{ document.querySelector('[data-tab=auth]').click(); const list=document.querySelector('#authType'); list.value='none'; list.dispatchEvent(new Event('change',{bubbles:true})); }`);
    if (verb) await type("#httpMethod", verb);
    await type("#requestUrl", url);
  };
  const send = async () => {
    const before = received.length;
    await shortcut("Enter");
    await until(`$('#sendRequest').textContent==='Send'`);
    assert.equal(received.length, before + 1);
  };
  const changes = () => read(`$('.compare-summary strong')?.textContent`);

  const environment = (name) => js(`{ const list=document.querySelector('#environmentSelect'); list.value=[...list.options].find(({text})=>text===${JSON.stringify(name)}).value; list.dispatchEvent(new Event('change',{bubbles:true})); }`);
  const tab = (name) => js(`[...document.querySelectorAll('.work-tab')].find(node=>node.querySelector('.label').textContent===${JSON.stringify(name)}).click()`);

  // The second environment is the same server under /staging.
  await js(`document.querySelector('#envButton').click()`);
  await js(`[...document.querySelectorAll('[data-view=environments] button')].find(node=>node.textContent==='새 환경').click()`);
  await until(`$('#dialog').open`);
  await type("#dialogName", "Staging");
  await js(`document.querySelector('#dialogConfirm').click()`);
  await until(`$('#environmentSelect').selectedOptions[0].text==='Staging'`);
  await js(`[...document.querySelectorAll('.env-details button')].find(node=>node.textContent==='줄 추가')?.click()`);
  await js(`{ const cells=[...document.querySelectorAll('.env-details input:not([type=checkbox])')].slice(-2); for (const [at,text] of ['baseUrl',${JSON.stringify(baseUrl + "/staging")}].entries()) { cells[at].value=text; cells[at].dispatchEvent(new Event('input',{bubbles:true})); } }`);
  await environment("Local");

  await check("comparing with the response before", async () => {
    await newRequest("Daily user", baseUrl + "/daily/user");
    await send();
    await shortcut("D", "shift");
    assert.match(await read(`$('.compare-empty').textContent`), /한 번 더 보내면/);
    await send();
    await until(`!!$('.compare-summary')`);
    // Other key order is no change; the time and the request id are.
    assert.equal(await changes(), "바뀐 곳 2개");
    assert.deepEqual(await read(`all('.compare-line.change del').map(node=>node.textContent).length`), 2);
    await js(`document.querySelector('.compare-options input').click()`);
    await until(`$('.compare-summary strong')?.textContent==='바뀐 곳이 없어요'`);
    assert.match(await read(`$('.compare-summary').textContent`), /비교에서 뺀 값/);
    await js(`document.querySelector('.compare-options input').click()`);
    await until(`$('.compare-summary strong')?.textContent==='바뀐 곳 2개'`);
    await js(`document.querySelector('.compare-ignore').click()`);
    await until(`$('.compare-chip')?.textContent==='createdAt'`);
    await until(`$('.compare-summary strong')?.textContent==='바뀐 곳 1개'`);
    await screenshot("compare");
    await js(`document.querySelector('.compare-chip').click()`);
    await until(`!$('.compare-chip') && $('.compare-summary strong')?.textContent==='바뀐 곳 2개'`);
  });
  await check("choosing an older response in History", async () => {
    await send();
    await shortcut("3", "alt", "shift");
    assert.equal(await read(`$('.response-toolbar .active').textContent`), "History");
    assert.equal(await read(`all('.history-entry').length`), 3);
    await js(`[...document.querySelectorAll('.history-entry button')].at(-1).click()`);
    await until(`!!$('.compare-summary')`);
    assert.equal(await read(`$('.compare-pickers select').selectedIndex`), await read(`$('.compare-pickers select').options.length-1`));
  });
  await check("sending to another environment", async () => {
    await tab("Daily user");
    await type("#requestUrl", "{{baseUrl}}/daily/user");
    await send();
    received.length = 0;
    await shortcut("4", "alt", "shift");
    await js(`document.querySelector('.compare-send').click()`);
    await js(`[...document.querySelectorAll('#itemMenu button')].find(node=>node.textContent==='Staging').click()`);
    await until(`$('.compare-pickers select:last-child')?.selectedOptions[0].text.includes('Staging')`);
    assert.deepEqual(received, ["GET /staging/daily/user"]);
    await until(`$('.compare-summary strong')?.textContent==='바뀐 곳 4개'`); // Status, plan, time and request id.
    assert.match(await read(`$('.compare-pickers select').selectedOptions[0].text`), /^지금 · Local/);
    assert.match(await read(`$('.metrics').textContent`), /^200/, "the response area keeps the answer of the environment in use");
    await screenshot("compare-environments");
  });
  await check("a request that writes is asked about first", async () => {
    await newRequest("Daily order", "{{baseUrl}}/daily/order", "POST");
    await send();
    received.length = 0;
    await shortcut("D", "shift");
    const ask = async () => {
      await js(`document.querySelector('.compare-send').click()`);
      await js(`[...document.querySelectorAll('#itemMenu button')].find(node=>node.textContent==='Staging').click()`);
      await until(`$('#dialog').open`);
    };
    await ask();
    assert.match(await read(`$('#dialog').textContent`), /Staging 환경으로 보낼까요\?.*POST/s);
    await closeDialog();
    await pause(200);
    assert.deepEqual(received, []);
    await ask();
    await js(`document.querySelector('#dialogConfirm').click()`);
    await until(`!!$('.compare-summary')`);
    assert.deepEqual(received, ["POST /staging/daily/order"]);
  });
  await check("10 MB responses", async () => {
    await newRequest("Daily big", baseUrl + "/daily/big");
    await send();
    await send();
    await js(`{ window.longest=0; let from=performance.now(); window.ticking=setInterval(()=>{ const now=performance.now(); window.longest=Math.max(window.longest,now-from); from=now; },10); }`);
    const from = Date.now();
    await shortcut("D", "shift");
    await until(`$('.compare-summary strong')?.textContent==='바뀐 곳 2개'`); // The value and the request id.
    const took = Date.now() - from;
    const longest = await js(`(clearInterval(window.ticking), window.longest)`);
    console.log(`[smoke] compared 10 MB in ${took} ms, longest pause ${Math.round(longest)} ms`);
    assert.ok(await read(`all('.compare-result *').length`) < 4000);
    assert.ok(longest < 1500, `the window stood still for ${Math.round(longest)} ms`);
    await shortcut("1", "alt", "shift");
    await shortcut("F");
    await write("999999");
    await until(`$('.find-count').textContent==='1 / 1'`);
    assert.equal(await js(`(()=>{ const body=document.querySelector('.response-body'); return body.scrollTop>1000; })()`), true, "the match far down is shown");
    await press("Escape");
    assert.equal(await read(`!!$('.response-find')`), false);
  });
  await check("quick find by keyboard only", async () => {
    await shortcut("K");
    assert.equal(await read(`$('#quickFind').open && document.activeElement.id`), "quickFindInput");
    await write("daily user");
    assert.match(await read(`$('.quick-find-item[aria-selected=true]').textContent`), /GETDaily user/);
    await press("Enter");
    assert.deepEqual(await read(`[$('#quickFind').open, $('.work-tab.active .label').textContent]`), [false, "Daily user"]);
    // The method and a part of the address find it too, and the same keys close it.
    await shortcut("P");
    await write("post /daily");
    assert.match(await read(`$('.quick-find-item[aria-selected=true]').textContent`), /Daily order/);
    await shortcut("K");
    assert.equal(await read(`$('#quickFind').open`), false);
    // What was open before comes first.
    await shortcut("K");
    assert.match(await read(`$('.quick-find-item').textContent`), /Daily big/);
    await press("Escape");
    // Closed and opened again at once, it is still filled.
    await js(`{ document.querySelector('#quickFindButton').click(); document.querySelector('#quickFind').close(); document.querySelector('#quickFindButton').click(); }`);
    await pause();
    assert.ok(await read(`all('.quick-find-item').length`) > 5);
    await press("Escape");
    // Open and send at once.
    received.length = 0;
    await shortcut("K");
    await write("dailyuser");
    await shortcut("Enter");
    await poll(() => received.length === 1);
    await until(`$('#sendRequest').textContent==='Send'`);
    // An action, by the first letters of its Korean name.
    await shortcut("K");
    await write("ㄷㅊㅋ");
    await press("Enter");
    assert.equal(await read(`$('#dialog').open && !!$('.shortcut-groups')`), true);
    await screenshot("shortcuts");
  });
  await check("switching the environment", async () => {
    await shortcut("E", "shift");
    await write("stag");
    await press("Enter");
    assert.equal(await read(`$('#environmentSelect').selectedOptions[0].text`), "Staging");
    await shortcut("E", "shift");
    await write("local");
    await press("Enter");
    assert.equal(await read(`$('#environmentSelect').selectedOptions[0].text`), "Local");
  });
  await check("keys for the open request", async () => {
    await tab("Daily user");
    await shortcut("L");
    assert.equal(await read(`document.activeElement.id`), "requestUrl");
    for (const [number, name] of [["2", "Headers"], ["6", "Docs"], ["1", "Params"]]) {
      await shortcut(number, "alt");
      assert.match(await read(`$('.request-pane .subtabs .active').textContent`), new RegExp("^" + name));
    }
    const names = () => read(`all('.work-tab .label').map(node=>node.textContent)`);
    const before = await names();
    await shortcut("[");
    assert.equal((await names()).indexOf("Daily user"), before.indexOf("Daily user") - 1);
    await shortcut("]");
    assert.deepEqual(await names(), before);
    await shortcut("D");
    const copy = await read(`$('.work-tab.active .label').textContent`);
    assert.match(copy, /^Daily user .*2/);
    await press("F2");
    assert.equal(await read(`$('#dialogName').value`), copy);
    await type("#dialogName", "Daily copy");
    await js(`document.querySelector('#dialogConfirm').click()`);
    await until(`$('.work-tab.active .label').textContent==='Daily copy'`);
    const list = await read(`document.body.classList.contains('sidebar-collapsed')`);
    await shortcut("\\");
    assert.equal(await read(`document.body.classList.contains('sidebar-collapsed')`), !list);
    await shortcut("\\");
  });
  await check("cancelling and copying", async () => {
    await newRequest("Daily slow", baseUrl + "/daily/slow");
    await shortcut("Enter");
    await until(`$('#sendRequest').textContent!=='Send'`);
    await shortcut(".");
    await until(`$('#sendRequest').textContent==='Send'`);
    await shortcut("C", "shift");
    assert.match(await read(`$('#status').textContent`), /복사할 응답 본문이 없어요/);
  });
  await check("typing never runs a command", async () => {
    await shortcut("L");
    const tabs = await read(`all('.work-tab').length`), url = await read(`$('#requestUrl').value`);
    received.length = 0;
    for (const key of ["d", "w", "n", "k", "1", "[", "."]) win.webContents.sendInputEvent({ type: "keyDown", keyCode: key }), win.webContents.sendInputEvent({ type: "char", keyCode: key }), win.webContents.sendInputEvent({ type: "keyUp", keyCode: key });
    await pause();
    assert.deepEqual(await read(`[all('.work-tab').length, !!$('dialog[open]')]`), [tabs, false]);
    assert.deepEqual(received, []);
    assert.notEqual(await read(`$('#requestUrl').value`), url);
  });
  await check("responses from before the window was opened", async () => {
    await tab("Daily user");
    await shortcut("S", "shift");
    await until(`$('#status').textContent.includes('워크스페이스를 저장')`);
    await new Promise((resolve) => { win.webContents.once("did-finish-load", resolve); win.webContents.reload(); });
    await js("window.appReady");
    assert.equal(await read(`$('.work-tab.active .label').textContent`), "Daily user");
    await shortcut("3", "alt", "shift");
    await until(`all('.history-entry').length>3`);
    assert.match(await read(`$('.history-entry').textContent`), /(Local|Staging) · 20\d/);
    await send();
    await js(`document.querySelector('.history-entry button').click()`);
    await until(`!!$('.compare-summary')`);
    // What was opened before is remembered too.
    await shortcut("K");
    assert.match(await read(`$('.quick-find-item').textContent`), /Daily/);
  });
  assert.deepEqual(problems, []);
}
module.exports = { serve, run };
