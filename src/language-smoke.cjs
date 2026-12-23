const assert = require("node:assert/strict");

// Runs only from smoke.cjs. Opens every screen in English and looks for Korean
// left in text, tooltips, placeholders, labels and choices.
async function run({ js, poll, screenshot }) {
  const shown = `[...(() => {
    // The posts are written by people, and the button repeats the latest title.
    const posts='.announcement-item', korean=/[가-힣]/, found=new Set(), walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    while(walker.nextNode()) if(korean.test(walker.currentNode.data)&&!walker.currentNode.parentElement.closest(posts)) found.add(walker.currentNode.data.trim());
    for(const node of document.body.querySelectorAll('[title],[placeholder],[aria-label]'))
      for(const name of ['title','placeholder','aria-label']) if(korean.test(node.getAttribute(name)||'')&&!(node.id==='announcementButton'&&name==='title')) found.add(name+': '+node.getAttribute(name));
    found.delete('한국어'); // The language list shows each language under its own name.
    return found;
  })()]`;
  const choose = async (language) => {
    await js(`document.querySelector('#settingsButton').click()`);
    await js(`{ const list=document.querySelector('#languageSelect'); list.value=${JSON.stringify(language)}; list.dispatchEvent(new Event('change',{bubbles:true})); }`);
    await poll(() => js(`document.documentElement.lang===${JSON.stringify(language)} && document.querySelector('#dialog').open`));
  };
  const check = async (place) => assert.deepEqual(await js(shown), [], `Korean on the English screen: ${place}`);
  const press = async (selector, place = selector) => {
    assert.equal(await js(`(() => { const node=document.querySelector(${JSON.stringify(selector)}); node?.click(); return !!node; })()`), true, `${selector} is missing`);
    await js(`new Promise(resolve=>setTimeout(resolve,60))`);
    await check(place);
  };
  const cancel = () => js(`document.querySelectorAll('dialog[open]').forEach(node=>node.close()); document.querySelector('#itemMenu')?.hidePopover()`);
  // Opens each item of a list that is drawn again after every click.
  const each = async (selector, reset) => {
    if (reset) await js(`document.querySelector(${JSON.stringify(reset)}).click()`);
    const count = await js(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
    assert.ok(count > 0, `${selector} is missing`);
    for (let index = 0; index < count; index++) {
      if (reset) await js(`document.querySelector(${JSON.stringify(reset)}).click()`);
      const name = await js(`(() => { const node=document.querySelectorAll(${JSON.stringify(selector)})[${index}]; const name=node?.textContent; node?.click(); return name; })()`);
      await js(`new Promise(resolve=>setTimeout(resolve,60))`);
      await check(`${selector} "${name}"`);
      if (await js(`document.querySelector('#dialog').open`)) await cancel();
    }
  };

  await choose("en");
  assert.equal(await js(`document.querySelector('#dialogTitle').textContent`), "Settings");
  await check("settings");
  await screenshot("settings-en");
  await cancel();
  await each(".overview-item button", "#collectionHome");
  for (const name of ["#envButton", "#specButton", "#gitButton", "#runnerButton", "#mockButton"]) await press(name);
  for (const name of ["#newCollection", "#newRequest", "#quickFindButton", "#shortcuts", "#exportActiveCollection", "#tree .more"]) {
    await press(name);
    await cancel();
  }
  await press("#mcpButton");
  await each("#mcpDialog [data-client]", "#mcpButton");
  await js(`[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes('Current user')).click()`);
  await each(".request-pane [data-tab]");
  await js(`document.querySelector('#sendRequest').click()`);
  await poll(() => js(`!!document.querySelector('.response-toolbar [data-tab]')`));
  await each(".response-toolbar [data-tab]");
  await screenshot("request-en");
  await js(`[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes('Login')).click()`); // Needs no value from another request.
  await press(".request-concurrent-button");
  await press("[data-mode=steady]");
  await press(".concurrent-list-button");
  await press("[data-mode=race]");
  await js(`{ const count=document.querySelector('[data-name=concurrency]'); count.value=2; count.dispatchEvent(new Event('input',{bubbles:true})); }`);
  await js(`document.querySelector('#sendConcurrent').click()`);
  await poll(() => js(`document.querySelector('#dialog').open`));
  await check("the question before concurrent requests");
  await js(`document.querySelector('#dialogConfirm').click()`);
  await poll(() => js(`/^(Done|Passed|Failed)/.test(document.querySelector('.concurrent-verdict').textContent)`));
  await check("the result of concurrent requests");
  await press(".concurrent-rows .concurrent-row");
  await screenshot("concurrent-en");
  await press(".concurrent-back");
  await js(`document.querySelector('#networkButton').click()`);
  await each("#networkDrawer .network-detail-tabs button");
  await js(`document.querySelector('#networkDrawer .network-close').click()`);
  await choose("ko");
  assert.equal(await js(`document.querySelector('#dialogTitle').textContent`), "설정");
  await cancel();
}
module.exports = { run };
