"use strict";

const http = require("node:http");
const { timingSafeEqual } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { DEFAULT_CALLBACK } = require("./config.mjs");

// Receives the answer of a login in the browser, as RFC 8252 describes: a port
// on this computer only, open from the start of one login to its end.

const HOSTS = { "127.0.0.1": ["127.0.0.1"], "[::1]": ["::1"], localhost: ["127.0.0.1", "::1"] };
const TRIES = 5;

// Servers compare this address letter by letter (RFC 6749, 3.1.2.3), so it goes
// out as it was typed, and not as URL would write it: without ":80", with a "/".
function callbackAddress(value) {
  const typed = String(value || "").trim() || DEFAULT_CALLBACK;
  const [, start, port = "", path = ""] = /^(http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::(\d+))?(\/[^\s?#\\]*)?$/i.exec(typed) || [];
  if (!start || !URL.canParse(typed)) throw Error(tr`Callback URL은 ${DEFAULT_CALLBACK}처럼 이 컴퓨터의 주소여야 해요.`);
  const url = new URL(typed), chosen = Number(port);
  return {
    addresses: HOSTS[url.hostname], port: chosen, path: url.pathname,
    redirectUri: (opened) => chosen ? typed : `${start}:${opened}${path}`,
    // What a browser calls this address. It leaves the usual port out.
    hosts: (opened) => [...(opened === 80 ? [url.hostname] : []), `${url.hostname}:${opened}`],
  };
}

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
};
const escaped = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
// Nothing is loaded from elsewhere, and the address with the code goes nowhere.
// `done` runs when the browser has the page, and also when it went away before that.
function answer(res, status, title, text, done) {
  if (done) res.once("close", done);
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", Connection: "close",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Free Rider</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;padding:24px;background:#131415;color:#e7e8e9;font:15px/1.6 system-ui,sans-serif}h1{margin:0 0 4px;font-size:20px}p{margin:0;color:#b0b4b9}</style>
<h1>${escaped(title)}</h1><p>${escaped(text)}</p>`);
}

const listen = (server, port, host) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen({ port, host, exclusive: true }, () => { server.off("error", reject); resolve(server.address().port); });
});
const shut = (servers) => {
  for (const server of servers) { server.close(); server.closeAllConnections(); }
};
// "localhost" may be either address, and the browser picks one.
async function openPorts({ addresses, port }, handler) {
  for (let time = 1; ; time += 1) {
    const servers = [];
    let chosen = port;
    try {
      for (const address of addresses) {
        const server = http.createServer(handler);
        try { chosen = await listen(server, chosen, address); } catch (error) {
          // This computer has no such address, so nobody can listen there either.
          if (address === "::1" && servers.length && ["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(error.code)) continue;
          throw error;
        }
        servers.push(server);
      }
      return { servers, port: chosen };
    } catch (error) {
      shut(servers);
      if (error.code === "EACCES") throw Error(tr`${chosen}번 포트를 열 권한이 없어요. Callback URL의 포트를 바꿔요.`, { cause: error });
      if (error.code !== "EADDRINUSE") throw error;
      if (port || time >= TRIES) throw Error(tr`${chosen}번 포트를 다른 프로그램이 쓰고 있어요. Callback URL의 포트를 바꿔요.`, { cause: error });
    }
  }
}

// { redirectUri, code: Promise, close(reason) }. `code` settles once, and the
// port is closed by then, whatever ended the login.
async function waitForCallback({ callbackUrl, state, timeoutMs }) {
  const address = callbackAddress(callbackUrl);
  let settle, timer, servers = [], hosts = [];
  const code = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  code.catch(() => {}); // It may end before anybody waits for it.
  const finish = (how, value) => {
    if (!settle) return;
    clearTimeout(timer);
    const { [how]: end } = settle;
    settle = null;
    shut(servers);
    end(value);
  };
  const handler = (req, res) => {
    let url;
    try { url = new URL(req.url, "http://callback"); } catch { return res.writeHead(400, { Connection: "close" }).end(); }
    const refuse = (status) => answer(res, status, tr("로그인 주소가 아니에요"), tr("Free Rider에서 로그인을 다시 시작해요."));
    if (!settle || !hosts.includes(req.headers.host) || url.pathname !== address.path) return refuse(404);
    if (req.method !== "GET") return refuse(405);
    const one = (name) => { const all = url.searchParams.getAll(name); return all.length === 1 ? all[0] : ""; };
    // Not the answer to this login. Another page may have sent it, so it does not end the login either.
    if (!same(one("state"), state)) return refuse(400);
    const failure = one("error"), received = one("code");
    if (failure || !received) {
      const error = Object.assign(Error(failure || "no code"), { oauth: { error: failure, description: one("error_description") } });
      return answer(res, 400, tr("로그인하지 못했어요"), tr("까닭은 Free Rider에 나와요. 이 창은 닫아도 돼요."), () => finish("reject", error));
    }
    answer(res, 200, tr("로그인을 확인했어요"), tr("Free Rider로 돌아가요. 이 창은 닫아도 돼요."), () => finish("resolve", received));
  };
  const opened = await openPorts(address, handler);
  servers = opened.servers;
  hosts = address.hosts(opened.port);
  timer = setTimeout(() => finish("reject", Error(tr`${Math.round(timeoutMs / 60000)}분 안에 로그인하지 않아서 그만뒀어요.`)), timeoutMs);
  return { redirectUri: address.redirectUri(opened.port), code, close: (reason) => finish("reject", reason) };
}

module.exports = { callbackAddress, waitForCallback };
