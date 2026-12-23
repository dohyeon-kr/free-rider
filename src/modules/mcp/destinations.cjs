"use strict";

const { tr } = require("../../i18n.mjs");
const { isOldRecord } = require("./redact.cjs");
const { originOf, ownOrigins } = require("./origins.cjs");
const { short } = require("./approvals.cjs");

// The one door every request passes that an AI tool starts, or that goes
// somewhere else because of one. It does not guess whether something secret is
// inside: a server this collection never used is asked about, whatever is sent.
//
// It looks at the final address, after variables and scripts, and before
// anything leaves this computer, a DNS lookup included.
//
// preference: remembers the answers. history(): Track's records.
// ask(question): asks the person; throws when the answer is not yes.
// mock(): { url, target(sent) } of the running Mock server, or null. target() is
//   the server it would pass this call on to, or "" when a rule answers.
function createDestinations({ preference, history = () => [], ask, mock = () => null, collectionOf = async () => null }) {
  const allowedNow = new Set(); // Also remembered when the settings file cannot be written.
  const waiting = new Map(), refused = new Set();
  const key = (collectionId, origin) => JSON.stringify([collectionId, origin]);

  function remember(collectionId, origin) {
    if (!origin || allowedNow.has(key(collectionId, origin))) return;
    allowedNow.add(key(collectionId, origin));
    if (preference.allowed(collectionId, origin)) return;
    try { preference.allow(collectionId, origin); } catch (error) { console.error("an allowed address was not saved", error); }
  }
  // Records of earlier versions count as well. Newer ones do not have to: what
  // the person sends is remembered right here, when it passes.
  const usedBefore = (collectionId, origin) => history().some((entry) => isOldRecord(entry) && entry.collectionId === collectionId &&
    !entry.via && entry.source !== "mock-proxy" && originOf(entry.request?.url) === origin);
  function known(collectionId, origin) {
    if (allowedNow.has(key(collectionId, origin)) || preference.allowed(collectionId, origin)) return true;
    if (!usedBefore(collectionId, origin)) return false;
    remember(collectionId, origin);
    return true;
  }

  // Where a request really ends up: behind our own Mock server is another one.
  function resolve(sent) {
    const running = mock();
    const origin = originOf(sent.url);
    if (!running?.url || origin !== originOf(running.url)) return { origin, viaMock: false };
    const target = running.target(sent);
    return target ? { origin: originOf(target), viaMock: true, mockCollectionId: running.collectionId } : { origin: "", viaMock: true, answered: true };
  }
  const unclear = () => Object.assign(Error(tr("주소를 확인할 수 없어서 보내지 않았어요.")), { approval: "refused" });

  // Before something an AI tool started is sent.
  // `approve` asks in the name of that tool call. `detail`: what is sent, with secrets hidden.
  async function agent({ collection, name = "", approve = ask, detail = "", lines = [], ...sent }) {
    const { origin, viaMock, answered, mockCollectionId } = resolve(sent);
    if (answered) return "";
    if (!origin) throw unclear();
    if (!known(collection.id, origin)) {
      await approve({
        kind: "address",
        title: tr("처음 쓰는 주소로 보낼까요?"),
        address: origin,
        lines: [
          tr("이 컬렉션에서 처음 쓰는 주소예요. 허용하면 이 주소는 다시 묻지 않아요."),
          ...(viaMock ? [tr("Mock 서버를 거쳐서 가요.")] : []),
          tr`컬렉션: ${short(collection.title)}`,
          ...(name ? [tr`요청: ${short(name)}`] : []),
          ...lines,
        ],
        detail,
      });
      remember(collection.id, origin);
    }
    if (mockCollectionId) remember(mockCollectionId, origin);
    return origin;
  }

  const moved = ({ collection, origin, name, before = "" }) => ({
    kind: "moved",
    title: tr("처음 쓰는 주소로 보낼까요?"),
    address: origin,
    lines: [
      tr("AI 도구가 이 컬렉션을 바꾼 뒤 처음 쓰는 주소예요. 직접 정한 주소가 맞는지 확인해요."),
      ...(before && before !== origin ? [tr`전에 쓰던 주소: ${before}`] : []),
      tr`컬렉션: ${short(collection.title)}`,
      ...(name ? [tr`요청: ${short(name)}`] : []),
    ],
  });
  // Before something the person sends. Nothing is asked unless an AI tool
  // changed this collection and the address is one the person never used.
  async function person({ collection, request, environment, url, name = request?.name, ...sent }) {
    if (!collection?.id) return;
    const { origin, answered } = resolve({ ...sent, url });
    if (answered || !origin) return;
    if (!known(collection.id, origin) && preference.touched(collection.id) && !preference.own(collection.id, origin)) {
      // Another environment is another server anyway, for example when the answers of two are compared.
      const last = history().find((entry) => entry.collectionId === collection.id && entry.requestId === request?.id && !entry.via && entry.source !== "mock-proxy" &&
        (!entry.environmentName || !environment?.name || entry.environmentName === environment.name));
      try {
        await ask(moved({ collection, origin, name, before: originOf(last?.request?.url) }));
      } catch (error) {
        throw Object.assign(Error(tr("보내지 않았어요. 주소를 확인한 뒤 다시 보내요.")), { approval: error.approval || "refused" });
      }
    }
    remember(collection.id, origin);
  }

  // The Mock server is about to pass a call on. Whoever made it came through a
  // local port, so nobody knows who it was: the server it goes to decides.
  async function forward({ collection, url }) {
    const origin = originOf(url), id = key(collection.id, origin);
    if (known(collection.id, origin)) return;
    if (!preference.touched(collection.id) || preference.own(collection.id, origin)) return;
    const stop = () => Object.assign(Error(tr`${origin} 주소를 앱에서 허용하지 않아서 보내지 않았어요.`), { status: 502 });
    if (refused.has(id)) throw stop();
    if (!waiting.has(id))
      waiting.set(id, ask({ ...moved({ collection, origin }), lines: [
        tr("Mock 서버가 이 주소로 요청을 넘기려고 해요. AI 도구가 이 컬렉션을 바꾼 뒤 처음 쓰는 주소예요."),
        tr`컬렉션: ${short(collection.title)}`,
      ] }).finally(() => waiting.delete(id)));
    try {
      await waiting.get(id);
    } catch (error) {
      if (error.approval === "refused") refused.add(id); // Asked again after the Mock server is started again.
      throw stop();
    }
    remember(collection.id, origin);
  }

  return {
    agent, person, forward, known, remember,
    // Before the first change by an AI tool: what the collection uses now is the person's.
    touch(collection, state) {
      if (collection?.id && !preference.touched(collection.id)) preference.touch(collection.id, ownOrigins(collection, state));
    },
    // An address the person's own saved requests may go to counts as theirs.
    trusted: (collectionId, origin) => known(collectionId, origin) || (preference.touched(collectionId) ? preference.own(collectionId, origin) : false),
    mockStarted: () => refused.clear(),
  };
}

module.exports = { createDestinations };
