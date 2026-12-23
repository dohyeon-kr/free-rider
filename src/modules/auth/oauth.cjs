"use strict";

const { createHash, randomBytes } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { fetchText } = require("../runner/index.cjs");
const { interpolate } = require("../runner/request.cjs");
const { GRANTS } = require("./config.mjs");
const { callbackAddress, waitForCallback } = require("./loopback.cjs");

// OAuth 2.0: Authorization Code with PKCE (RFC 6749, 7636, 8252) and Client
// Credentials. No Implicit or Password grant (RFC 9700, 2.1.2 and 2.4).
//
// This file knows no Electron. What it needs from outside:
// store: TokenStore. fetcher: sends the token request without cookies.
// openBrowser(url): the person's own browser.
// onChange(): something the screen shows has changed.

const LOGIN_MS = 5 * 60 * 1000;
const EARLY_MS = 60 * 1000; // Renewed this long before the end, so it does not end on the way.
const MOST_TOKEN = 32 * 1024; // More does not fit into a header anyway.
const MOST_SECONDS = 10 * 365 * 24 * 60 * 60; // A Date cannot hold every number a server may send.
// Characters of tokens that are over. Whoever hides secrets looks for each of
// them in every text, so it cannot be all since the app started.
const MOST_OVER = 64 * 1024;
const FORM = "application/x-www-form-urlencoded";

const random = () => randomBytes(32).toString("base64url");
const sha256 = (text, how) => createHash("sha256").update(text).digest(how);
// RFC 6749, 2.3.1: both are written like form values before they are joined.
const formValue = (text) => new URLSearchParams({ "": text }).toString().slice(1);

function endpoint(value, name) {
  let url;
  try { url = new URL(value); } catch { url = null; }
  // The browser is told to open one of these, so nothing but a web address may get through.
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname)
    throw Error(tr`${name}은 https://로 시작하는 전체 주소로 적어요.`);
  if (url.username || url.password || url.hash) throw Error(tr`${name}에 로그인 정보나 #을 넣지 않아요.`);
  return url.toString();
}
// The settings with their {{variables}} filled in.
function resolveSettings(auth, values) {
  const text = (name) => interpolate(auth[name] ?? "", values).trim();
  const grantType = auth.grantType || GRANTS[0];
  if (!GRANTS.includes(grantType)) throw Error(tr`지원하지 않는 Grant Type이에요: ${grantType}`);
  const login = grantType === "authorization_code";
  const settings = {
    grantType, tokenUrl: text("tokenUrl"), clientId: text("clientId"), clientSecret: interpolate(auth.password ?? "", values),
    scope: text("scope"), audience: text("audience"), clientAuth: auth.clientAuth === "body" ? "body" : "header",
    authUrl: login ? text("authUrl") : "", callbackUrl: login ? text("callbackUrl") : "",
  };
  for (const [name, label] of [...(login ? [["authUrl", "Auth URL"]] : []), ["tokenUrl", "Access Token URL"], ["clientId", "Client ID"]])
    if (!settings[name]) throw Error(tr`Auth 탭에서 ${label} 칸을 채워요.`);
  if (login) {
    settings.authUrl = endpoint(settings.authUrl, "Auth URL");
    callbackAddress(settings.callbackUrl);
  }
  settings.tokenUrl = endpoint(settings.tokenUrl, "Access Token URL");
  return settings;
}
// A token is used and renewed only with the server and client it came from. With
// another token address, also one an AI tool wrote, it is another token, so a
// refresh token never goes there.
const printOf = ({ grantType, authUrl, tokenUrl, clientId, scope, audience }) =>
  sha256(JSON.stringify([grantType, authUrl, tokenUrl, clientId, scope, audience]), "hex").slice(0, 32);

const ended = (token, now) => !!token.expiresAt && now >= token.expiresAt;
const endsSoon = (token, now) => !!token.expiresAt && now >= token.expiresAt - Math.min(EARLY_MS, (token.expiresAt - token.obtainedAt) / 2);

function createOAuth({ store, fetcher = fetch, openBrowser, onChange = () => {}, now = Date.now, loginMs = LOGIN_MS }) {
  const running = new Map(); // One renewal at a time: a refresh token often works only once.
  const failures = new Map();
  const asking = new Set(); // Token requests on their way.
  let login = null;
  let over = []; // [{ collectionId, value }], the latest last. Not in the file.

  const ids = ({ collectionId, environmentId, owner }) => ({ collectionId, environmentId, owner });
  const isAt = (target) => (item) => ["collectionId", "environmentId", "owner"].every((name) => item[name] === target[name]);
  const idOf = (target, settings) => JSON.stringify([target.collectionId, target.environmentId, target.owner, printOf(settings)]);

  function reason(answer, secrets) {
    let text = [answer.error, answer.description].filter(Boolean).join(" · ") || tr("까닭을 알려 주지 않았어요.");
    // Some servers repeat what they were sent.
    for (const secret of secrets) if (secret?.length >= 3) text = text.replaceAll(secret, "••••••");
    return text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").slice(0, 300);
  }
  const valuesOf = ({ accessToken, refreshToken }) => [accessToken, refreshToken].filter(Boolean);
  // A replaced or deleted token stays hidden for a while: an answer that holds it may still be coming.
  function retire(token) {
    const values = valuesOf(token);
    over = over.filter(({ value }) => !values.includes(value)).concat(values.map((value) => ({ collectionId: token.collectionId, value })));
    for (let total = over.reduce((sum, { value }) => sum + value.length, 0); total > MOST_OVER;) total -= over.shift().value.length;
  }
  // What comes back for these is not kept any more.
  function drop(wanted) {
    for (const work of asking) if (wanted(work)) {
      work.dropped = true;
      running.delete(work.id);
    }
  }
  // Sends one token request (RFC 6749, 3.2), keeps the token and returns it.
  async function request(target, settings, grant, { previous = null, signal } = {}) {
    const work = { id: idOf(target, settings), ...ids(target), dropped: false };
    asking.add(work);
    try {
      const token = await fetchToken(target, settings, grant, { previous, signal });
      // It was deleted, or somebody logged in again, while this was on its way.
      // The request that waits for it still gets one.
      if (work.dropped || signal?.aborted) {
        retire(token);
        return store.get(work.id) || token;
      }
      asking.delete(work);
      if (grant.grant_type === "authorization_code") drop(({ id }) => id === work.id);
      failures.delete(work.id);
      const replaced = store.get(work.id);
      const saved = store.set(token);
      if (replaced) retire(replaced);
      await saved;
      onChange();
      return token;
    } finally {
      asking.delete(work);
    }
  }
  async function fetchToken(target, settings, grant, { previous, signal }) {
    const { headers, body } = tokenRequest(settings, grant);
    const secrets = [settings.clientSecret, grant.refresh_token, grant.code, grant.code_verifier];
    const response = await fetchText(settings.tokenUrl, { method: "POST", headers, body, signal }, fetcher);
    let value = null;
    try { value = JSON.parse(response.body); } catch {}
    if (!value || typeof value !== "object") value = {};
    if (response.status < 200 || response.status > 299 || value.error)
      throw Object.assign(Error(tr`토큰을 받지 못했어요. HTTP ${response.status} · ${reason({ error: String(value.error || ""), description: String(value.error_description || "") }, secrets)}`),
        { refused: value.error === "invalid_grant" });
    if (typeof value.access_token !== "string" || !value.access_token)
      throw Error(tr("토큰 응답에 access_token이 없어요. Access Token URL이 맞는지 확인해요."));
    if (value.access_token.length > MOST_TOKEN || String(value.refresh_token || "").length > MOST_TOKEN) throw Error(tr("토큰이 너무 길어서 쓸 수 없어요."));
    // RFC 6749, 7.1: a token of a kind this app does not know must not be used.
    if (value.token_type !== undefined && !/^bearer/i.test(String(value.token_type)))
      throw Error(tr`지원하지 않는 토큰 종류예요: ${reason({ error: String(value.token_type) }, secrets)}`);
    const seconds = Number(value.expires_in), obtainedAt = now();
    return {
      id: idOf(target, settings), ...ids(target), accessToken: value.access_token,
      // RFC 6749, 6: without a new one the old one stays good.
      refreshToken: settings.grantType === "client_credentials" ? "" : typeof value.refresh_token === "string" && value.refresh_token || previous?.refreshToken || "",
      expiresAt: value.expires_in !== undefined && value.expires_in !== null && Number.isFinite(seconds) ? obtainedAt + Math.min(Math.max(0, seconds), MOST_SECONDS) * 1000 : 0,
      obtainedAt, scope: typeof value.scope === "string" ? value.scope : settings.scope,
    };
  }
  function tokenRequest(settings, grant) {
    const headers = { "Content-Type": FORM, Accept: "application/json" };
    const fields = { ...grant };
    if (settings.clientSecret && settings.clientAuth === "header")
      headers.Authorization = "Basic " + Buffer.from(formValue(settings.clientId) + ":" + formValue(settings.clientSecret)).toString("base64");
    else {
      fields.client_id = settings.clientId;
      if (settings.clientSecret) fields.client_secret = settings.clientSecret;
    }
    return { url: settings.tokenUrl, method: "POST", headers, body: new URLSearchParams(fields).toString() };
  }
  const withAudience = (settings, fields) => ({ ...fields, ...(settings.audience ? { audience: settings.audience } : {}) });
  const clientGrant = (settings) => withAudience(settings, { grant_type: "client_credentials", ...(settings.scope ? { scope: settings.scope } : {}) });
  const refreshGrant = (token) => ({ grant_type: "refresh_token", refresh_token: token.refreshToken });

  // `check` is asked by everybody who needs the token, because each may be
  // allowed to go somewhere else. The request itself is sent once for all.
  async function renew(target, settings, token, { check, signal }) {
    const id = idOf(target, settings), grant = settings.grantType === "client_credentials" ? clientGrant(settings) : refreshGrant(token);
    await check?.(tokenRequest(settings, grant));
    const newer = store.get(id);
    if (newer && newer !== token && !endsSoon(newer, now())) return newer; // Renewed while the person was asked.
    if (!running.has(id)) {
      const run = request(target, settings, settings.grantType === "client_credentials" ? grant : refreshGrant(newer || token), { previous: newer || token })
        .catch((error) => {
          if (running.get(id) === run) { failures.set(id, error.message); onChange(); }
          throw error;
        })
        .finally(() => { if (running.get(id) === run) running.delete(id); });
      run.catch(() => {});
      running.set(id, run);
    }
    // Stopping the request does not stop the renewal: the new refresh token in it would be lost.
    return Promise.race([running.get(id), new Promise((_, reject) => {
      const stop = () => reject(Error(tr("요청을 취소했습니다.")));
      if (signal?.aborted) stop();
      signal?.addEventListener("abort", stop, { once: true });
    })]);
  }

  // Electron writes errors with all their properties to the log, so only the
  // addresses are in there, and not where the log looks.
  const loginNeeded = (text, { authUrl, tokenUrl }) =>
    Object.defineProperty(Object.assign(Error(text), { loginNeeded: true }), "addresses", { value: { authUrl, tokenUrl } });
  // What there is for a request, without asking the server. `good` is false when a
  // new token has to come first, and it throws when only a login helps.
  async function look(target) {
    await store.load();
    const settings = resolveSettings(target.auth, target.values), token = store.get(idOf(target, settings));
    if (token && !endsSoon(token, now())) return { settings, token, good: true };
    if (settings.grantType !== "client_credentials" && !token?.refreshToken) {
      if (token && !ended(token, now())) return { settings, token, good: true };
      throw loginNeeded(token ? tr("토큰이 만료됐어요. Auth 탭에서 다시 로그인해요.")
        : tr("OAuth 2.0 토큰이 없어요. Auth 탭에서 토큰 받기를 눌러 로그인해요."), settings);
    }
    return { settings, token, good: false };
  }
  // The token for a request that is about to be sent. Never opens a browser.
  async function authorize(target, how = {}) {
    const { settings, token, good } = await look(target);
    if (good) return { token, renewed: false };
    try {
      return { token: await renew(target, settings, token, how), renewed: true };
    } catch (error) {
      if (error.approval || how.signal?.aborted) throw error;
      const kept = store.get(idOf(target, settings)); // Maybe from a login in the meantime.
      if (kept && !ended(kept, now())) return { token: kept, renewed: false }; // Still good, if only for a moment.
      // RFC 6749, 5.2: the refresh token itself is over, so only a login helps.
      if (error.refused) throw loginNeeded(tr`${error.message} Auth 탭에서 다시 로그인해요.`, settings);
      throw error;
    }
  }

  // Gets a new token because the person asked for one.
  async function obtain(target, { check } = {}) {
    await store.load();
    const settings = resolveSettings(target.auth, target.values);
    if (settings.grantType === "client_credentials") {
      await renew(target, settings, store.get(idOf(target, settings)), { check });
      return;
    }
    await signIn(target, settings, check);
  }
  async function signIn(target, settings, check) {
    cancel();
    const id = idOf(target, settings), mine = login = { id, ...ids(target), until: now() + loginMs, stop: null, stopped: false };
    const stopped = () => Object.assign(Error(tr("로그인을 취소했어요.")), { cancelled: true });
    failures.delete(id);
    onChange();
    let callback = null;
    try {
      // Both addresses are checked before the browser opens, not after the login.
      await check?.({ url: settings.authUrl, method: "GET", headers: {}, body: "" });
      await check?.({ url: settings.tokenUrl, method: "POST", headers: {}, body: "" });
      const state = random(), verifier = random();
      if (mine.stopped) throw stopped();
      callback = await waitForCallback({ callbackUrl: settings.callbackUrl, state, timeoutMs: loginMs });
      mine.stop = () => callback.close(stopped());
      if (mine.stopped) throw stopped();
      mine.until = now() + loginMs;
      onChange();
      const url = new URL(settings.authUrl); // RFC 6749, 3.1: its own query stays.
      for (const [name, value] of Object.entries(withAudience(settings, {
        response_type: "code", client_id: settings.clientId, redirect_uri: callback.redirectUri, ...(settings.scope ? { scope: settings.scope } : {}),
        state, code_challenge: sha256(verifier, "base64url"), code_challenge_method: "S256",
      }))) url.searchParams.set(name, value);
      await openBrowser(url.toString());
      const code = await callback.code;
      const exchange = new AbortController();
      mine.stop = () => exchange.abort();
      await request(target, settings, { grant_type: "authorization_code", code, redirect_uri: callback.redirectUri, code_verifier: verifier }, { signal: exchange.signal });
      if (exchange.signal.aborted) throw stopped();
    } catch (error) {
      const shown = mine.stopped ? stopped() : error.oauth ? Error(tr`로그인하지 못했어요. ${reason(error.oauth, [settings.clientSecret])}`) : error;
      if (!shown.cancelled) failures.set(id, shown.message);
      throw shown;
    } finally {
      callback?.close(stopped());
      if (login === mine) login = null;
      onChange();
    }
  }
  function cancel() {
    if (!login) return false;
    login.stopped = true;
    login.stop?.();
    login = null;
    onChange();
    return true;
  }

  // What the screen shows about a token. The token itself never goes there.
  async function status(target) {
    await store.load();
    // The settings may be other ones by now, but it is still the login of this place.
    const waitingUntil = login && isAt(target)(login) ? login.until : 0;
    let settings;
    try { settings = resolveSettings(target.auth, target.values); } catch (error) {
      return { state: "unset", problem: error.message, waitingUntil, waitingOther: !!waitingUntil };
    }
    const id = idOf(target, settings), token = store.get(id);
    return {
      state: !token ? "none" : ended(token, now()) ? "expired" : "ready",
      grantType: settings.grantType, problem: failures.get(id) || "", waitingUntil, waitingOther: !!waitingUntil && login.id !== id,
      ...(token ? { expiresAt: token.expiresAt, scope: token.scope, canRefresh: !!token.refreshToken, kept: store.kept } : {}),
    };
  }
  async function refresh(target, { check } = {}) {
    await store.load();
    const settings = resolveSettings(target.auth, target.values), token = store.get(idOf(target, settings));
    if (settings.grantType !== "client_credentials" && !token?.refreshToken) throw Error(tr("refresh token이 없어요. 다시 로그인해요."));
    await renew(target, settings, token, { check });
  }
  // Also those from before the settings were changed.
  const clear = (target) => forget(isAt(target));
  // wanted({ collectionId, environmentId, owner }): whether its tokens go away.
  async function forget(wanted) {
    await store.load();
    if (login && wanted(login)) cancel();
    drop(wanted);
    const problems = [...failures.keys()].filter((id) => {
      const [collectionId, environmentId, owner] = JSON.parse(id); // See idOf.
      return wanted({ collectionId, environmentId, owner });
    });
    for (const id of problems) failures.delete(id);
    const gone = store.list().filter(wanted);
    gone.forEach(retire);
    const removing = store.remove((token) => gone.includes(token));
    if (gone.length || problems.length) onChange();
    await removing;
  }
  return {
    load: () => store.load(),
    look, authorize, obtain, refresh, clear, forget, cancel, status,
    signingIn: () => !!login,
    // What has to stay hidden, for the places that hide secrets.
    secrets: (collectionId) => [...new Set([...store.list().flatMap((token) => valuesOf(token).map((value) => ({ collectionId: token.collectionId, value }))), ...over]
      .filter((item) => collectionId === undefined || item.collectionId === collectionId).map(({ value }) => value))],
  };
}

module.exports = { createOAuth, resolveSettings };
