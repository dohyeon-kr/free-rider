"use strict";

const { tr } = require("../../i18n.mjs");
const { REDACTED, secretsIn } = require("./redact.cjs");

// ws://host and http://host are the same server.
const originOf = (value) => {
  try { return new URL(value).origin.replace(/^ws/, "http"); } catch { return ""; }
};
// Where a person sent this collection's requests from the app. What an agent
// sent does not make an address familiar, and the Mock proxy records its own calls.
const usedByPerson = (entries, collectionId, origin) => (entries || []).some((entry) =>
  entry.collectionId === collectionId && !entry.via && entry.source !== "mock-proxy" && originOf(entry.request?.url) === origin);

// Before a request leaves, look at what is really in it (after variables, Auth
// and the Before script). A secret may go where this collection already sends
// it. Any other address is asked about, because an agent that was talked into
// it could otherwise send a key anywhere.
//
// usual(origin): the user sent a request of this collection there before, or
//   allowed it. An address only an agent used does not count.
// upstream: where the running Mock proxy forwards to. Its own local address
//   says nothing about who gets the secret.
function createSendGuard({ collection, request, secrets, supplied = new Set(), usual, allow, approve, mock = null }) {
  return async function beforeSend({ url, headers = {}, body }) {
    let origin = originOf(url);
    if (mock && origin === originOf(mock.url)) {
      if (!mock.upstream) return;
      origin = originOf(mock.upstream);
    }
    if (!origin) return;
    const text = [url, JSON.stringify(headers), typeof body === "string" ? body : JSON.stringify(body ?? "")].join("\n");
    const found = secretsIn(text, secrets).filter((secret) =>
      // What this server handed out itself, or what the agent typed, is no news to them.
      secret.origin !== origin && !supplied.has(secret.value));
    if (!found.length || await usual(origin)) return;
    const names = [...new Set(found.map(({ label }) => label === REDACTED ? tr("직접 입력한 인증값") : label))];
    await approve({
      kind: "secret",
      title: tr`${origin} 주소로 비밀값을 보낼까요?`,
      lines: [
        tr`이 컬렉션에서 처음 쓰는 주소예요.`,
        tr`요청: ${collection.title} · ${request.name || request.url}`,
        tr`들어 있는 값: ${names.join(", ")}`,
      ],
    });
    allow(origin);
  };
}

module.exports = { createSendGuard, originOf, usedByPerson };
