"use strict";

// A small OAuth 2.0 server for tests, and the smoke test of the login. The app
// itself never loads this file.
const assert = require("node:assert/strict");
const http = require("node:http");
const { createHash, randomBytes } = require("node:crypto");

const CLIENT = { id: "free-rider-test", secret: "client secret:+/1" };

// Checks what a strict server checks: PKCE, the redirect address, one use per
// code and per refresh token. `change` lets a test bend the next answers.
async function createLoginServer({ expiresIn = 3600, client = CLIENT, change = {} } = {}) {
  const codes = new Map(), refreshTokens = new Set(), accessTokens = new Set(), seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, "http://server");
    seen.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body, form: Object.fromEntries(new URLSearchParams(body)) });
    const json = (status, value) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname === "/authorize") {
      const { redirect_uri: back, state, code_challenge: challenge } = Object.fromEntries(url.searchParams);
      const target = new URL(back), code = randomBytes(12).toString("hex");
      if (change.deny) target.searchParams.set("error", "access_denied");
      else {
        codes.set(code, { back, challenge });
        target.searchParams.set("code", code);
      }
      target.searchParams.set("state", change.state ?? state);
      return res.writeHead(302, { Location: target.toString() }).end();
    }
    if (url.pathname === "/token") {
      if (change.wait) await change.wait;
      if (change.token) return change.token(req, res, body);
      const form = Object.fromEntries(new URLSearchParams(body));
      const [, basic] = /^Basic (.+)$/.exec(req.headers.authorization || "") || [];
      const [id, secret] = basic ? Buffer.from(basic, "base64").toString().split(":").map((part) => decodeURIComponent(part.replaceAll("+", " "))) : [form.client_id, form.client_secret];
      if (id !== client.id || (secret ?? "") !== client.secret) return json(401, { error: "invalid_client" });
      if (form.grant_type === "authorization_code") {
        const issued = codes.get(form.code);
        codes.delete(form.code);
        if (!issued || issued.back !== form.redirect_uri || issued.challenge !== createHash("sha256").update(form.code_verifier || "").digest("base64url"))
          return json(400, { error: "invalid_grant", error_description: "The code does not fit." });
      } else if (form.grant_type === "refresh_token") {
        if (!refreshTokens.delete(form.refresh_token)) return json(400, { error: "invalid_grant", error_description: "The refresh token is over." });
      } else if (form.grant_type !== "client_credentials") return json(400, { error: "unsupported_grant_type" });
      const token = { access_token: "access-" + randomBytes(12).toString("hex"), token_type: "Bearer", expires_in: change.expiresIn ?? expiresIn, scope: form.scope };
      accessTokens.add(token.access_token);
      if (form.grant_type !== "client_credentials" && !change.noRefresh) refreshTokens.add(token.refresh_token = "refresh-" + randomBytes(12).toString("hex"));
      return json(200, token);
    }
    // Everything else is the API behind the login.
    const [, bearer] = /^Bearer (.+)$/.exec(req.headers.authorization || "") || [];
    if (url.pathname === "/events") return res.writeHead(accessTokens.has(bearer) ? 200 : 401, { "Content-Type": "text/event-stream" }).end('data: {"ok":true}\n\n');
    if (change.hold) await change.hold;
    if (url.pathname === "/echo") return json(200, { headers: req.headers });
    return accessTokens.has(bearer) ? json(200, { ok: true }) : json(401, { error: "invalid_token" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  return {
    url, client, seen, change, accessTokens, refreshTokens,
    requests: (path) => seen.filter((item) => item.path === path),
    auth: (extra = {}) => ({ type: "oauth2", grantType: "authorization_code", authUrl: url + "/authorize", tokenUrl: url + "/token",
      clientId: client.id, password: client.secret, scope: "read write", ...extra }),
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
// The browser of a person who says yes at once.
let away = false;
const openBrowser = async (url) => { if (!away) fetch(url).then((response) => response.text()).catch(() => {}); };

// Runs only from smoke.cjs: logs in from the Auth tab and sends requests with
// the token. Everything is pressed and typed the way a person does.
async function run({ js, poll, win, screenshot }) {
  const server = await createLoginServer({ expiresIn: 90 });
  const read = (expression) => js(`(()=>{ const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)]; return ${expression}; })()`);
  const until = (expression) => poll(() => read(expression)).catch(async () => { await screenshot("oauth-failed"); throw Error("never true: " + expression + "\n" + await read(`$('.oauth-token')?.textContent`)); });
  const type = (selector, value) => js(`{ const node=document.querySelector(${JSON.stringify(selector)}); node.value=${JSON.stringify(value)}; node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true})); if(node.tagName!=='SELECT')node.dispatchEvent(new Event('change',{bubbles:true})); }`);
  const press = (name) => js(`document.querySelector('[data-oauth-action="${name}"]').click()`);
  const state = (text) => until(`$('.oauth-token strong')?.textContent===${JSON.stringify(text)}`);
  const open = async (name) => {
    await js(`[...document.querySelectorAll('#tree .tree-label')].find(e=>e.textContent.includes(${JSON.stringify(name)})).click()`);
    await until(`!!$('#requestUrl')`);
    await js(`document.querySelector('[data-tab="auth"]').click()`);
  };
  try {
    await open("Current user");
    assert.equal(await read(`$('.oauth-token').hidden`), true, "an inherited Bearer Token has no login");
    await type("#authType", "basic");
    await js(`{ const node=document.querySelectorAll('.request-content input')[1]; node.value='kept-password'; node.dispatchEvent(new Event('input',{bubbles:true})); }`);
    await type("#authType", "oauth2");
    await until(`!!$('.oauth-fields')`);
    assert.equal(await read(`$('[data-oauth=password]').value`), "", "a Basic password does not become the client secret");
    await state("토큰을 받을 수 없어요");
    const { authUrl, tokenUrl, clientId, password, scope } = server.auth();
    for (const [name, value] of Object.entries({ authUrl, tokenUrl, clientId, password, scope })) await type(`[data-oauth=${name}]`, value);
    await state("토큰이 없어요");
    const url = await read(`$('#requestUrl').value`);
    await type("#requestUrl", server.url + "/me");
    await js(`document.querySelector('#sendRequest').click()`);
    await until(`$('.response-pane').textContent.includes('토큰 받기를 눌러')`);
    away = true;
    await press("obtain");
    await state("브라우저에서 로그인을 기다리고 있어요");
    await screenshot("oauth-waiting");
    await type("[data-oauth=scope]", "other");
    await until(`$('.oauth-token .hint').textContent.includes('설정이 바뀌었어요')`);
    assert.equal(await read(`!!$('[data-oauth-action=cancel]')`), true, "the login can still be stopped");
    await screenshot("oauth-waiting-changed");
    await type("[data-oauth=scope]", scope);
    await press("cancel");
    await state("토큰이 없어요");
    assert.equal(await read(`!!$('.oauth-token .error')`), false, "stopping is not an error");
    away = false;
    // The login is done, but the token comes only after it was stopped.
    let release;
    server.change.wait = new Promise((resolve) => { release = resolve; });
    await press("obtain");
    await poll(() => server.requests("/token").length === 1);
    await press("cancel");
    await state("토큰이 없어요");
    server.change.wait = null;
    release();
    await js(`new Promise(resolve=>setTimeout(resolve,300))`);
    assert.equal(await read(`$('.oauth-token strong').textContent`), "토큰이 없어요", "a token that comes too late is not kept");
    server.change.deny = true;
    await press("obtain");
    await until(`$('.oauth-token .error')?.textContent.includes('access_denied')`);
    server.change.deny = false;
    await press("obtain");
    await state("토큰을 받았어요");
    await js(`document.querySelector('#sendRequest').click()`);
    await until(`$('.response-pane .metrics b')?.textContent.startsWith('200')`);
    await screenshot("oauth");
    const [width, height] = win.getContentSize();
    for (const size of [1440, 900]) {
      win.setContentSize(size, 800);
      await js(`new Promise(resolve=>setTimeout(resolve,150))`);
      assert.deepEqual(await read(`all('.oauth-token, .oauth-token button, .oauth-fields :is(input, select)').filter(node=>node.getBoundingClientRect().right>innerWidth).length`), 0, `wider than the window at ${size}`);
      await screenshot("oauth-" + size);
    }
    win.setContentSize(width, height);
    // 90 seconds are over soon, so the next request gets a new one first.
    const focused = (name) => until(`document.activeElement.dataset.oauthAction===${JSON.stringify(name)}`);
    await js(`document.querySelector('[data-oauth-action=refresh]').focus()`);
    await press("refresh");
    await poll(() => server.requests("/token").some(({ form }) => form.grant_type === "refresh_token"));
    await state("토큰을 받았어요");
    await focused("refresh");
    const secrets = [...server.accessTokens, ...server.refreshTokens];
    assert.ok(secrets.length >= 3);
    const seen = await js(`(async()=>JSON.stringify([document.documentElement.innerHTML, await window.client['workspace-load'](), await window.client['network-history']()]))()`);
    for (const secret of secrets) assert.ok(!seen.includes(secret), "the page never gets a token");
    await type("#authType", "basic");
    assert.equal(await read(`all('.request-content input')[1].value`), "kept-password", "trying another type loses nothing");
    await type("#authType", "oauth2");
    await until(`$('[data-oauth=clientId]')?.value===${JSON.stringify(clientId)}`);
    await state("토큰을 받았어요");
    await js(`document.querySelector('[data-oauth-action=clear]').focus()`);
    await press("clear");
    await state("토큰이 없어요");
    await focused("obtain");
    await type("[data-oauth=grantType]", "client_credentials");
    await until(`!$('[data-oauth=authUrl]')`);
    await js(`document.querySelector('#sendRequest').click()`);
    await state("토큰을 받았어요");
    await until(`$('.response-pane .metrics b')?.textContent.startsWith('200')`);
    await press("clear");
    await state("토큰이 없어요");
    await type("#authType", "inherit");
    await until(`$('.oauth-token')?.hidden===true`);
    await type("#requestUrl", url);
  } finally {
    away = false;
    await server.close();
  }
}

module.exports = { CLIENT, createLoginServer, openBrowser, run };
