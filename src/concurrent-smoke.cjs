const assert = require("node:assert/strict");
const { createLoginServer } = require("./oauth-smoke.cjs");

// Runs only from smoke.cjs: sending one request many times at once, from the button to the results.
let coupons = 0, big = 0;
const received = [], held = new Set();
const LARGE = "x".repeat(200_000);
function serve(req, res) {
  const url = new URL(req.url, "http://local");
  if (!url.pathname.includes("/concurrent/")) return false;
  received.push({ path: url.pathname, token: req.headers.authorization, number: req.headers["x-number"] });
  const answer = (status, body) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); };
  req.resume();
  if (url.pathname.endsWith("/coupon")) {
    // Reads, waits, then writes: two of these at once both see that nobody was first.
    const first = coupons;
    setTimeout(() => { if (first) return answer(409, { error: "already used" }); coupons++; answer(200, { coupon: "WELCOME" }); }, 60);
  } else if (url.pathname.endsWith("/once")) {
    const mine = coupons++ === 0;
    setTimeout(() => mine ? answer(200, { coupon: "WELCOME" }) : answer(409, { error: "already used" }), 20);
  } else if (url.pathname.endsWith("/big")) answer(200, { at: big++, text: LARGE });
  else if (url.pathname.endsWith("/hold")) held.add(res);
  else answer(200, { hello: req.headers.authorization || "nobody" });
  return true;
}

async function run({ js, poll, win, baseUrl, screenshot }) {
  const pause = (ms = 80) => js(`new Promise(resolve=>setTimeout(resolve,${ms}))`);
  const read = (expression) => js(`(()=>{ const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)]; return ${expression}; })()`);
  const until = (expression) => poll(() => read(expression)).catch(() => { throw Error("never true: " + expression); });
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const type = (selector, value, event = "input") => js(`{ const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(String(value))}; input.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true})); }`);
  const press = async (keyCode) => {
    for (const kind of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type: kind, keyCode });
    await pause();
  };
  const mod = process.platform === "darwin" ? "meta" : "control";
  const newRequest = async (name, path, method, { keys = true } = {}) => {
    if (keys) win.webContents.sendInputEvent({ type: "keyDown", keyCode: "N", modifiers: [mod] });
    else await click(".new-request-tab");
    await until(`$('#dialog').open`);
    await type("#dialogName", name);
    await click("#dialogConfirm");
    await until(`!$('#dialog').open && $('.work-tab.active .label').textContent===${JSON.stringify(name)}`);
    await click("[data-tab=auth]");
    await type("#authType", "none", "change");
    await type("#httpMethod", method);
    await type("#requestUrl", baseUrl + path);
    await click(".request-concurrent-button");
    await until(`!!$('.concurrent')`);
  };
  const over = `/^(통과|실패|아직 알 수 없어요|멈췄어요|다 보냈어요|보내지 못했어요)/.test($('.concurrent-verdict').textContent)`;
  const confirm = async () => {
    await click("#sendConcurrent");
    await until(`$('#dialog').open || $('#errorDialog')?.open`);
    const question = await read(`$('#dialog').textContent`);
    await click("#dialogConfirm");
    await until(`!$('#dialog').open`);
    return question;
  };

  const focused = `(document.activeElement.id || document.activeElement.dataset.name || document.activeElement.className)`;

  // Double processing: this server gives the same coupon to everyone who asks at the same moment.
  await newRequest("Coupon", "/concurrent/coupon", "POST");
  assert.equal(await read(`$('#sendConcurrent').textContent`), "10개 보내기");
  await until(`${focused}==='concurrency'`); // The keyboard starts at the first number.
  assert.equal(await read(`all('.concurrent-expect select')[0].value`), "2xx", "a request that changes data starts with a condition");
  const before = received.length;
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: [mod] }); // The key that sends asks here too.
  await until(`$('#dialog').open`);
  await pause(700);
  await screenshot("concurrent-confirm");
  const question = await read(`$('#dialog').textContent`);
  assert.match(question, /POST/);
  assert.ok(question.includes(baseUrl), "the address is in the question");
  assert.match(question, /10개를 한꺼번에/);
  assert.match(question, /데이터를 바꿀 수 있어요/);
  assert.doesNotMatch(question, /이 컴퓨터가 아닌/);
  assert.equal(await read(`$('#dialog input[type=checkbox]')`), null, "there is no way to stop being asked");
  await click("#dialogCancel");
  await pause();
  assert.equal(received.length, before, "nothing is sent before the answer");
  await confirm();
  await until(over);
  assert.equal(received.length, before + 10);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^실패성공\(2xx\) 응답 10개/);
  assert.match(await read(`$('.concurrent-stats').textContent`), /보낸 시각 차이[\d.,]+ ms/);
  assert.match(await read(`$('.concurrent-note').textContent`), /HTTP\/1\.1.*연결 10개.*서버에 도착한 시각은 여기서 알 수 없어요/);
  assert.equal(await read(`all('.concurrent-rows .concurrent-row').length`), 10);
  assert.equal(await read(`$('.concurrent-sent-to').textContent`), `보낸 요청POST${baseUrl}/concurrent/coupon` + await read(`$('.concurrent-target .pill').textContent`));
  await until(`${focused}.startsWith('concurrent-verdict')`); // From the button that is over to what came back.
  await screenshot("concurrent-fail");
  // Again: the coupon is used now, so all get 409.
  await confirm();
  await until(over);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^실패성공\(2xx\) 응답 0개/);
  assert.match(await read(`$('.concurrent-stats').textContent`), /지난번/);

  // The request changes: the results still say what they are of, and are not compared.
  const other = await read(`$('.concurrent-target .pill').textContent`);
  await click(".concurrent-back");
  await type("#httpMethod", "PUT");
  await type("#requestUrl", baseUrl + "/concurrent/coupon/2");
  await click(".request-concurrent-button");
  assert.equal(await read(`$('.concurrent-target .method').textContent`), "PUT");
  assert.equal(await read(`$('.concurrent-sent-to').textContent`), `보낸 요청POST${baseUrl}/concurrent/coupon` + other);
  await confirm();
  await until(over);
  assert.equal(await read(`$('.concurrent-sent-to').textContent`), `보낸 요청PUT${baseUrl}/concurrent/coupon/2` + other);
  assert.doesNotMatch(await read(`$('.concurrent-stats').textContent`), /지난번/);

  // The same with a server that does it right, and one request looked at in full.
  coupons = 0;
  await newRequest("Coupon once", "/concurrent/once", "POST");
  await confirm();
  await until(over);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^통과/);
  assert.deepEqual(await read(`all('.concurrent-groups .concurrent-group-list')[1].textContent.match(/\\d+개/g)`), ["9개", "1개"]);
  await js(`document.querySelectorAll('.concurrent-group-list')[1].querySelectorAll('button')[1].click()`);
  assert.equal(await read(`all('.concurrent-rows .concurrent-row').filter(node=>!node.hidden).length`), 1, "a group shows only its own requests");
  await js(`[...document.querySelectorAll('.concurrent-rows .concurrent-row')].find(node=>!node.hidden).click()`);
  await until(`/WELCOME/.test($('.concurrent-detail').textContent)`);
  await click(".concurrent-detail [data-part=request]");
  await until(`/concurrent\\/once/.test($('.concurrent-sent')?.textContent)`);
  await click(".concurrent-list-head .compare-chip");
  await js(`document.querySelector('.concurrent-rows .concurrent-row[tabindex="0"]').focus()`);
  await press("Home");
  await press("Down");
  await until(`/#2/.test($('.concurrent-detail').textContent)`);
  await screenshot("concurrent-detail");
  // Another tab and back: the results are still there.
  await js(`[...document.querySelectorAll('.work-tab')].find(node=>node.querySelector('.label').textContent==='Coupon').click()`);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^실패/);
  await js(`[...document.querySelectorAll('.work-tab')].find(node=>node.querySelector('.label').textContent==='Coupon once').click()`);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^통과/);

  // Every request with a token of its own.
  await newRequest("Tokens", "/concurrent/hello", "GET");
  assert.equal(await read(`all('.concurrent-expect select')[0].value`), "", "a request that only reads starts without one");
  await click(".concurrent-back");
  await click("[data-tab=auth]");
  await type("#authType", "bearer", "change");
  await js(`{ const input=document.querySelector('[data-view=request] input[type=password]'); input.value='{{token}}-{{$index}}'; input.dispatchEvent(new Event('input',{bubbles:true})); }`);
  await click(".request-concurrent-button");
  await type("[data-name=concurrency]", 3);
  await click(".concurrent-list-button");
  await type(".concurrent-list textarea", "token\nkim\nlee");
  assert.match(await read(`$('.concurrent-list [role=status]').textContent`), /2줄 · token · 줄이 모자라면/);
  await screenshot("concurrent-list");
  const at = received.length;
  await confirm();
  await until(over);
  assert.deepEqual(received.slice(at).map(({ token }) => token).sort(), ["Bearer kim-1", "Bearer kim-3", "Bearer lee-2"]);
  assert.equal(await js(`JSON.stringify(localStorage).includes("lee")`), false, "the list is not kept");

  // OAuth 2.0: one token for all of them, and the page never gets it.
  const login = await createLoginServer();
  try {
    await newRequest("Login", "/concurrent/hello", "GET");
    await click(".concurrent-back");
    await type("#requestUrl", login.url + "/echo");
    await click("[data-tab=auth]");
    await type("#authType", "oauth2", "change");
    await type("[data-oauth=grantType]", "client_credentials", "change");
    await until(`!!$('.oauth-fields') && !$('[data-oauth=authUrl]')`);
    const { tokenUrl, clientId, password } = login.auth();
    for (const [name, value] of Object.entries({ tokenUrl, clientId, password })) await type(`[data-oauth=${name}]`, value);
    await click(".request-concurrent-button");
    assert.ok((await confirm()).includes(`먼저 ${login.url}에서 OAuth 2.0 토큰을 한 번 받아요.`));
    await until(over);
    assert.match(await read(`$('.concurrent-verdict').textContent`), /10\/10개가 응답을 받았어요/);
    assert.deepEqual([login.requests("/token").length, login.requests("/echo").length], [1, 10]);
    const [token] = login.accessTokens;
    assert.ok(login.requests("/echo").every(({ headers }) => headers.authorization === "Bearer " + token));
    await js(`document.querySelector('.concurrent-rows .concurrent-row').click()`);
    await until(`!!$('.concurrent-detail [data-part=body]')`);
    await click(".concurrent-detail [data-part=body]");
    await until(`$('.concurrent-detail').textContent.includes('Bearer [REDACTED]')`);
    await screenshot("concurrent-oauth");
    assert.equal(await js(`document.documentElement.innerHTML.includes(${JSON.stringify(token)})`), false);
    // The server says no: nothing goes out, and the reason is there.
    await click(".concurrent-back");
    await click("[data-tab=auth]");
    await type("[data-oauth=password]", "wrong");
    await type("[data-oauth=scope]", "other"); // Other settings, so another token.
    await click(".request-concurrent-button");
    await confirm();
    await until(`$('.concurrent-verdict').textContent.includes('invalid_client')`);
    assert.match(await read(`$('.concurrent-verdict').textContent`), /^보내지 못했어요.*invalid_client/);
    assert.deepEqual([login.requests("/token").length, login.requests("/echo").length], [2, 10]);
    // The groups after this one add environments, which asks again where a login goes.
    await click(".concurrent-back");
    await click("[data-tab=auth]");
    await type("#authType", "none", "change");
  } finally {
    await login.close();
  }

  // Stop: what has not gone out stays here.
  await newRequest("Hold", "/concurrent/hold", "GET");
  await click("[data-mode=steady]");
  await type("[data-name=concurrency]", 5);
  await type("[data-name=total]", 50);
  await type(".concurrent-expect select", "2xx", "change");
  assert.match(await confirm(), /동시에 5개씩, 모두 50개/);
  await poll(() => held.size === 5).catch(() => { throw Error(`only ${held.size} of 5 arrived`); });
  assert.equal(await read(`$('#sendConcurrent').textContent`), "멈추기");
  await until(`${focused}==='sendConcurrent'`); // One key press away from stopping.
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: ".", modifiers: [mod] });
  await until(over);
  await pause(200);
  assert.equal(held.size, 5);
  assert.match(await read(`$('.concurrent-groups').textContent`), /응답 없음5개안 보냄45개/);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^아직 알 수 없어요.*응답을 받지 못한 요청이 5개 있어요 · 나가지 않은 요청이 45개 있어요/);
  for (const res of held) res.destroy();
  held.clear();

  // Nobody listens there: none went out, so it is not called sent.
  await newRequest("Nobody", "/concurrent/hello", "GET");
  await click(".concurrent-back");
  await type("#requestUrl", "http://127.0.0.1:1/");
  await click(".request-concurrent-button");
  await confirm();
  await until(over);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /^보내지 못했어요나가지 않은 요청이 10개 있어요/);
  assert.match(await read(`$('#status').textContent`), /하나도 보내지 못했어요/);

  // 1,000 different answers of 200 KB each: the window keeps answering meanwhile. Without the
  // collection's scripts, which take longer than the sending.
  const scripts = async (on) => {
    await click("#scriptsButton");
    await until(`!!$('#view input[type=checkbox]')`);
    await js(`{ const box=document.querySelector('#view input[type=checkbox]'); if (box.checked!==${on}) box.click(); }`);
  };
  await scripts(false);
  await newRequest("Large", "/concurrent/big", "GET");
  await click("[data-mode=steady]");
  await type("[data-name=concurrency]", 50);
  await type("[data-name=total]", 1000);
  await js(`{ window.longest=0; let last=performance.now(); window.watching=setInterval(()=>{ const now=performance.now(); window.longest=Math.max(window.longest,now-last-10); last=now; },10); }`);
  const started = Date.now();
  await confirm();
  await until(over).catch(() => until(over)); // A slow computer may need longer than one wait.
  const took = Date.now() - started;
  assert.match(await read(`$('.concurrent-verdict').textContent`), /1000\/1000개가 응답을 받았어요/);
  await js(`document.querySelectorAll('.concurrent-rows .concurrent-row')[999].click()`);
  await until(`/#1000/.test($('.concurrent-detail').textContent)`);
  const longest = await js(`clearInterval(window.watching), window.longest`);
  console.log(`[smoke] concurrent: 1,000 answers of 200 KB in ${took} ms, the window waited ${Math.round(longest)} ms at most`);
  assert.ok(longest < 1500, `the window stood still for ${longest} ms`);
  await pause(700);
  await screenshot("concurrent-large");
  await click(".concurrent-back");
  assert.ok(await read(`!!$('#sendRequest')`), "back at the request");

  await scripts(true);
  await js(`[...document.querySelectorAll('.work-tab')].find(node=>node.querySelector('.label').textContent==='Large').click()`);

  // Opened again: the numbers are remembered, results are not. The page also forgets that
  // keys were pressed, so the checks after this one can reload it with unsaved edits.
  await click("#saveWorkspace");
  await until(`$('#status').textContent.includes('워크스페이스를 저장했습니다.')`);
  await new Promise((resolve) => { win.webContents.once("did-finish-load", resolve); win.webContents.reload(); });
  await js("window.appReady");
  await click(".request-concurrent-button");
  assert.deepEqual(await read(`[$('[data-name=concurrency]').value, $('[data-name=total]').value, $('.concurrent-shown').hidden]`), ["50", "1000", true]);
  await click(".concurrent-back");

  // Opened again while requests are going out: the page takes the run over, and can stop it.
  await newRequest("Reload", "/concurrent/hold", "GET");
  await click("[data-mode=steady]");
  await type("[data-name=concurrency]", 4);
  await type("[data-name=total]", 40);
  await click("#saveWorkspace");
  await until(`$('#status').textContent.includes('워크스페이스를 저장했습니다.')`);
  await confirm();
  await poll(() => held.size === 4);
  await js(`[...document.querySelectorAll('.work-tab')].find(node=>node.querySelector('.label').textContent==='Large').click()`);
  const reload = async () => {
    await new Promise((resolve) => { win.webContents.once("did-finish-load", resolve); win.webContents.reload(); });
    await js("window.appReady");
  };
  await reload();
  await until(`$('.work-tab.active .label').textContent==='Reload' && $('#sendConcurrent')?.textContent==='멈추기'`);
  assert.match(await read(`$('.concurrent-verdict').textContent`), /보내는 중.*0\/40개/);
  assert.equal(await read(`$('.concurrent-sent-to').textContent.includes('/concurrent/hold')`), true);
  const [answered] = held;
  held.delete(answered);
  answered.end("{}");
  await until(`/1\\/40개/.test($('.concurrent-verdict').textContent)`);
  await poll(() => held.size === 4);
  await screenshot("concurrent-reload");
  await click("#sendConcurrent");
  await until(over);
  assert.match(await read(`$('.concurrent-groups').textContent`), /200.*1개응답 없음4개안 보냄35개/);
  for (const res of held) res.destroy();
  held.clear();
  await confirm();
  await poll(() => held.size === 4); // Nothing is in the way of the next one.
  await click("#sendConcurrent");
  await until(over);
  for (const res of held) res.destroy();
  held.clear();

  // The same with a request that was never saved: there is no place to show it, so it stops.
  // Made without a key press, after which the page would not let itself be reloaded.
  await newRequest("Never saved", "/concurrent/hold", "GET", { keys: false });
  await click("[data-mode=steady]");
  await type("[data-name=concurrency]", 2);
  await type("[data-name=total]", 30);
  await confirm();
  await poll(() => held.size === 2);
  await reload();
  await until(`$('#status').textContent.includes('동시 요청을 멈췄어요')`);
  for (const res of held) res.end("{}");
  await pause(300);
  assert.equal(held.size, 2, "nothing more arrived");
  held.clear();
}
module.exports = { run, serve };
