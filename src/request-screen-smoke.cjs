const assert = require("node:assert/strict");

// Runs only from smoke.cjs: what stays correct on the request screen while a big
// response, an open menu or a hidden request list is in the way.
const LINES = 39_000;
const spaced = "<h1>Title</h1>\n\n\n<p>한글</p>\n" + Array.from({ length: 900 }, (_, i) => (i % 7 ? `line ${i}` : "")).join("\n") + "\nend";
const bodies = {
  "/numbers": () => JSON.stringify(Array.from({ length: LINES }, (_, i) => i % 10)),
  "/spaced": () => spaced,
  "/short": () => "{}",
};
function serve(req, res) {
  const body = bodies[req.url]?.();
  if (body === undefined) return false;
  if (req.url === "/spaced") res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(body);
  return true;
}

async function run({ js, poll, win, baseUrl }) {
  const problems = [];
  const check = async (name, test) => {
    try { await test(); }
    catch (error) { problems.push(`${name}: ${error.message}`); }
    await js(`document.querySelectorAll(':popover-open').forEach(node=>node.hidePopover()); document.querySelector('#dialog').close()`);
  };
  const shortcut = async (keyCode, ...more) => {
    for (const type of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers: [process.platform === "darwin" ? "meta" : "control", ...more] });
    await js(`new Promise(resolve=>setTimeout(resolve,80))`);
  };
  const type = (selector, value) => js(`{ const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('input',{bubbles:true})); }`);
  const confirm = async () => {
    await js(`document.querySelector('#dialogConfirm').click()`);
    await poll(() => js(`!document.querySelector('#dialog').open`));
  };
  const status = (text) => poll(() => js(`document.querySelector('#status').textContent.includes(${JSON.stringify(text)})`));
  const label = () => js(`document.querySelector('.work-tab.active .label').textContent`);
  const newRequest = async (name) => {
    await js(`document.querySelector('#newRequest').click()`);
    await type("#dialogName", name);
    await confirm();
  };
  const send = async (path) => {
    await type("#requestUrl", baseUrl + path);
    await js(`document.querySelector('#sendRequest').click()`);
    await poll(() => js(`document.querySelector('#sendRequest').textContent==='Send' && !!document.querySelector('.response-body')`));
  };
  // Median time from one typed letter to the next painted frame.
  const typing = () => js(`(async()=>{
    const input=document.querySelector('#requestUrl'), times=[];
    for(let i=0;i<9;i++){
      const from=performance.now();
      input.value+='x'; input.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve)));
      times.push(performance.now()-from);
    }
    return times.sort((a,b)=>a-b)[4];
  })()`);
  // Holds one menu item, as a click that arrives after the menu lost its request would.
  const hold = (opener, item) => js(`document.querySelector(${JSON.stringify(opener)}).click(); window.heldItem=[...document.querySelectorAll('#itemMenu button')].find(node=>node.textContent===${JSON.stringify(item)}); if(!window.heldItem) throw new Error('missing menu item')`);

  await newRequest("Big response");
  await js(`{ document.querySelector('[data-tab=auth]').click(); const list=document.querySelector('#authType'); list.value='none'; list.dispatchEvent(new Event('change',{bubbles:true})); }`);
  await check("typing beside a long response", async () => {
    await send("/short");
    const short = await typing();
    await send("/numbers");
    const nodes = await js(`document.querySelectorAll('.response-body *').length`);
    assert.ok(nodes < 6000, `${LINES} lines made ${nodes} elements`);
    const long = await typing();
    assert.ok(long < short + 100, `one letter took ${Math.round(long)} ms, ${Math.round(short)} ms with a short response`);
  });
  await check("a long response is complete and numbered", async () => {
    assert.equal(await js(`document.querySelector('.response-body').textContent`), JSON.stringify(JSON.parse(bodies["/numbers"]()), null, 2));
    await js(`{ const body=document.querySelector('.response-body'); body.scrollTop=body.scrollHeight; }`);
    await poll(() => js(`(()=>{ const body=document.querySelector('.response-body'), last=[...body.querySelectorAll('.line')].at(-1); body.scrollTop=body.scrollHeight; return last?.textContent===']' && last.getBoundingClientRect().bottom<=body.getBoundingClientRect().bottom+1; })()`));
    assert.deepEqual(await js(`(()=>{ const lines=[...document.querySelectorAll('.response-body .line')]; return [0,1,-1].map(at=>getComputedStyle(lines.at(at),'::before').content); })()`), ['"1"', '"2"', `"${LINES + 2}"`]);
    assert.equal(await js(`(()=>{ const last=[...document.querySelectorAll('.response-body .line')].at(-1), number=getComputedStyle(last,'::before'); return parseFloat(number.height)<=last.offsetHeight+1 && parseFloat(number.width)>20; })()`), true, "a line number is drawn on one line");
  });
  await check("copying keeps empty lines", async () => {
    await send("/spaced");
    assert.equal(await js(`(()=>{ getSelection().selectAllChildren(document.querySelector('.response-body')); return getSelection().toString(); })()`), spaced);
    // Lines get their numbers while scrolling; the selection made before that stays whole.
    await js(`{ const body=document.querySelector('.response-body'), end=body.lastChild.firstChild; getSelection().setBaseAndExtent(body.querySelector('.line').firstChild,0,end,end.length); body.scrollTop=body.scrollHeight; }`);
    await poll(() => js(`!!document.querySelector('.response-body').lastChild.querySelector('.line')`));
    assert.equal(await js(`getSelection().getRangeAt(0).toString()`), spaced); // This window is hidden: ask the range, not what is drawn.
    await js(`getSelection().empty()`);
  });

  for (const [item, act, read] of [
    ["이름 변경", () => type("#dialogName", "New name"), async () => assert.equal(await label(), "New name")],
    ["폴더로 이동", () => type("#dialogContent input", "moved"), async () => assert.match(await js(`document.querySelector('.request-place').textContent`), /moved$/)],
  ]) await check(`"${item}" after saving with the menu open`, async () => {
    await type("#requestUrl", baseUrl + "/short?" + encodeURIComponent(item));
    await hold(".request-menu", item);
    await shortcut("S");
    await status("요청을 저장했습니다");
    await js(`window.heldItem.click()`);
    await act();
    await confirm();
    await read();
    await shortcut("S");
    await status("요청을 저장했습니다");
    await read();
  });
  await check("a tab menu still works after the tabs were drawn again", async () => {
    const names = () => js(`[...document.querySelectorAll('.work-tab .label')].map(node=>node.textContent)`);
    const before = await names();
    await js(`{ const tab=[...document.querySelectorAll('.work-tab')].at(-1), box=tab.getBoundingClientRect(); tab.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:box.left+5,clientY:box.top+5})); window.heldItem=document.querySelector('#itemMenu button'); }`);
    assert.equal(await js(`getComputedStyle(document.querySelector('#itemMenu')).webkitAppRegion`), "no-drag");
    await shortcut("S");
    await js(`window.heldItem.click()`);
    assert.deepEqual(await names(), [...before.slice(0, -2), before.at(-1), before.at(-2)]);
  });
  await check("a shortcut closes the open menu", async () => {
    await js(`document.querySelector('.request-menu').click()`);
    await shortcut("S");
    assert.equal(await js(`!!document.querySelector('#itemMenu')`), false);
  });
  await check("a menu deletes its own collection, not the one opened meanwhile", async () => {
    const titles = () => js(`[...document.querySelectorAll('.collection-row .tree-label')].map(node=>node.textContent)`);
    const before = await titles();
    await js(`document.querySelector('#newCollection').click(); [...document.querySelectorAll('#dialogContent button')].find(node=>node.textContent==='빈 컬렉션으로 시작').click()`);
    await type("#dialogName", "Throwaway");
    await confirm();
    await hold(".collection-row:last-child .more, .collection-row:nth-last-child(1) .more", "컬렉션 삭제");
    await shortcut("1");
    await js(`window.heldItem.click()`);
    await confirm();
    await status("컬렉션을 삭제했습니다");
    assert.deepEqual(await titles(), before);
  });
  await check("search opens a hidden request list", async () => {
    await js(`document.querySelector('#sidebarResizer').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    assert.equal(await js(`document.body.classList.contains('sidebar-collapsed')`), true);
    await shortcut("F", "shift");
    assert.deepEqual(await js(`[document.body.classList.contains('sidebar-collapsed'), document.activeElement.id]`), [false, "search"]);
  });
  await check("the Interceptors hint names the Console tab", async () => {
    await js(`document.querySelector('#scriptsButton').click()`);
    assert.match(await js(`document.querySelector('[data-view=scripts]').textContent`), /Console/);
  });
  assert.deepEqual(problems, []);
}
module.exports = { serve, run };
