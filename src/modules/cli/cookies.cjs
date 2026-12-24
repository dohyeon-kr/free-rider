"use strict";

// The app keeps cookies between requests, so a login step works for the steps
// after it. Node's fetch keeps none, so the command line has this jar for one Ride.
// It follows RFC 6265 and does what the app's browser engine was seen to do.

const { tr } = require("../../i18n.mjs");

const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$|\.localhost$/;
const safePlace = (url) => url.protocol === "https:" || LOOPBACK.test(url.hostname);
const isAddress = (host) => /^[\d.]+$|^\[/.test(host);

const below = (host, domain) => host === domain || (host.endsWith("." + domain) && !isAddress(host));
const inPath = (path, wanted) => path === wanted || (path.startsWith(wanted) && (wanted.endsWith("/") || path[wanted.length] === "/"));

function parse(line, url, now) {
  const [pair, ...parts] = line.split(";"), at = pair.indexOf("=");
  const name = pair.slice(0, Math.max(at, 0)).trim(), value = pair.slice(at + 1).trim();
  if (!name && !value) return null;
  const has = new Map(parts.map((part) => {
    const equals = part.indexOf("=");
    return equals < 0 ? [part.trim().toLowerCase(), ""] : [part.slice(0, equals).trim().toLowerCase(), part.slice(equals + 1).trim()];
  }));
  const domain = (has.get("domain") || "").replace(/^\./, "").toLowerCase(), secure = has.has("secure");
  // A site may share a cookie with its parent, not with every address that ends alike ("com").
  if (domain && (!below(url.hostname, domain) || (!domain.includes(".") && domain !== url.hostname))) return null;
  if (secure && !safePlace(url)) return null;
  if (/^none$/i.test(has.get("samesite") || "") && !secure) return null;
  if (/^__(?:secure|host)-/i.test(name) && !secure) return null;
  if (/^__host-/i.test(name) && (domain || has.get("path") !== "/")) return null;
  const path = has.get("path")?.startsWith("/") ? has.get("path") : url.pathname.slice(0, url.pathname.lastIndexOf("/")) || "/";
  const age = has.get("max-age"), until = Date.parse(has.get("expires") || "");
  const expires = /^-?\d+$/.test(age || "") ? now + Number(age) * 1000 : until; // NaN: until the Ride is over.
  return { name, value, domain: domain || url.hostname, hostOnly: !domain, path, secure, expires };
}

function createCookieJar({ fetcher = fetch, userAgent = "", now = Date.now } = {}) {
  let cookies = [];
  const alive = () => (cookies = cookies.filter(({ expires }) => !(expires <= now())));
  function get(address) {
    const url = new URL(address);
    return alive()
      .filter((item) => (item.hostOnly ? url.hostname === item.domain : below(url.hostname, item.domain)) &&
        inPath(url.pathname, item.path) && (!item.secure || safePlace(url)))
      .sort((left, right) => right.path.length - left.path.length);
  }
  function keep(address, lines) {
    for (const line of lines) {
      const cookie = parse(line, new URL(address), now());
      if (!cookie) continue;
      const same = cookies.findIndex((item) => ["name", "domain", "path", "hostOnly"].every((key) => item[key] === cookie[key]));
      if (same < 0) cookies.push(cookie);
      else cookies[same] = cookie;
    }
  }
  // Like fetch, with the jar. A stored cookie takes the place of a typed Cookie header, as in the app.
  async function send(address, options = {}) {
    const headers = { ...options.headers }, stored = get(address);
    const drop = (wanted) => { for (const name of Object.keys(headers)) if (name.toLowerCase() === wanted) delete headers[name]; };
    // Node would leave it out without a word, and the answer of another site would pass.
    if (Object.keys(headers).some((name) => name.toLowerCase() === "host"))
      throw Error(tr("Host 헤더는 직접 보낼 수 없어요. 헤더를 지우고 주소에 서버 이름을 적어요."));
    if (stored.length) {
      drop("cookie");
      headers.Cookie = stored.map(({ name, value }) => name ? `${name}=${value}` : value).join("; ");
    }
    if (userAgent && !Object.keys(headers).some((name) => name.toLowerCase() === "user-agent")) headers["User-Agent"] = userAgent;
    // A redirect is not followed, but the app keeps the cookies that came with it.
    // Node keeps no cache. But with If-None-Match, its default adds Pragma and
    // Cache-Control headers that nobody typed. "force-cache" does not.
    const response = await fetcher(address, { ...options, headers, redirect: "manual", cache: "force-cache" });
    keep(address, response.headers.getSetCookie());
    if (options.redirect === "error" && [301, 302, 303, 307, 308].includes(response.status) && response.headers.has("location")) {
      await response.body?.cancel();
      throw TypeError("unexpected redirect");
    }
    return response;
  }
  return { get, send };
}

module.exports = { createCookieJar };
