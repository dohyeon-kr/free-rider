"use strict";

// Any web page can make the browser call 127.0.0.1. The server has no password,
// so it only answers programs on this computer, never a page:
// - Host must be a loopback name. After DNS rebinding the browser still sends
//   the attacker's own name here.
// - Browsers add Origin to every POST and WebSocket. Agents do not, so the only
//   origin accepted is this server's own address.
// - Sec-Fetch-Site covers the plain GETs that carry no Origin.
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostOf(value) {
  try {
    const url = new URL("http://" + value);
    return url.pathname === "/" && !url.search && !url.username ? url : null;
  } catch {
    return null;
  }
}
function refusal(headers) {
  const host = hostOf(headers.host || "");
  if (!headers.host || !host || !LOOPBACK.has(host.hostname)) return "Forbidden host";
  const site = headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return "Forbidden origin";
  if (headers.origin === undefined) return "";
  let origin;
  try { origin = new URL(headers.origin); } catch { return "Forbidden origin"; }
  return origin.protocol === "http:" && LOOPBACK.has(origin.hostname) && origin.port === host.port
    ? "" : "Forbidden origin";
}

module.exports = { refusal };
