"use strict";

const { tr } = require("../../i18n.mjs");
const { short } = require("./approvals.cjs");
const { effectiveRequest } = require("../runner/context.cjs");
const { UNCLEAR, destinations } = require("./origins.cjs");
const { hiddenValue, redactHeaders, redactSettings } = require("./redact.cjs");

// What a change by an AI tool does to requests that were there before.
//
// There are many ways to change where a request goes or what a variable is: its
// value, switching it off, the same name in a request, a folder or a parameter,
// another environment, a new URL. So the tools do not each look for their own.
// Everything the collection would send is worked out before and after, and what
// differs is what the person is asked about.

const SHOWN = 6;
const selectedEnvironment = (state, collection) => {
  const list = collection.environments || [];
  return list.find((item) => item.id === state.selectedEnvironments?.[collection.id]) ||
    list.find((item) => item.id === collection.defaultEnvironment) || list[0];
};
const valueOf = ({ values, parameters }, name) =>
  String((parameters.has(name) ? parameters.get(name) : values[name]) ?? "");
// The person sees what is being put there. What was there before stays hidden if it is a secret.
const shownBefore = (name, value) => value === "" ? tr("(없음)") : hiddenValue(name, value) ? "••••••" : short(value, 200);

// What a request gets from its folders and its collection, as text for the person.
function inheritedOf(collection, group, known) {
  if (known.has(group)) return known.get(group);
  const { request: { headers, authConfig: auth } } = effectiveRequest(collection, { group, authConfig: { type: "inherit" } });
  const found = { headers: new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), [name, value]])),
    auth: ["bearer", "basic", "oauth2"].includes(auth.type) ? auth : { type: "none" } };
  known.set(group, found);
  return found;
}
const authText = (auth) => auth.type === "none" ? tr("(없음)") : Object.entries(redactSettings({ authConfig: auth }).authConfig)
  .filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`).join(", ");
// Moving a request, or filling a folder it is in, changes what is sent with it.
// [{ lines, requests }]: requests with the same difference together.
function inheritedChanges(old, next, mine) {
  const found = new Map(), was = new Map(), now = new Map(), requests = new Map((next.requests || []).map((item) => [item.id, item]));
  for (const request of old.requests || []) {
    const moved = requests.get(request.id);
    if (!moved || mine.has(request.id)) continue;
    const a = inheritedOf(old, request.group || "", was), b = inheritedOf(next, moved.group || "", now);
    const own = effectiveRequest({}, request).request, ownHeaders = new Set(Object.keys(own.headers).map((name) => name.toLowerCase()));
    const lines = [];
    for (const name of new Set([...a.headers.keys(), ...b.headers.keys()])) {
      const [x, y] = [a.headers.get(name), b.headers.get(name)];
      if (ownHeaders.has(name) || x?.[1] === y?.[1]) continue;
      if (x) lines.push({ sign: "-", header: x });
      if (y) lines.push({ sign: "+", header: y });
    }
    const inherits = request.authConfig ? request.authConfig.type === "inherit" : request.auth !== true;
    if (inherits && JSON.stringify(a.auth) !== JSON.stringify(b.auth)) lines.push({ sign: "-", auth: a.auth }, { sign: "+", auth: b.auth });
    if (!lines.length) continue;
    const id = JSON.stringify(lines);
    if (!found.has(id)) found.set(id, { lines, requests: [] });
    found.get(id).requests.push(moved.name || moved.url || "");
  }
  return [...found.values()];
}

// created: what AI tools made themselves since the app started.
function effectsOf(before, after, created) {
  const effects = [];
  for (const old of before.collections || []) {
    const next = (after.collections || []).find((item) => item.id === old.id);
    if (!next) continue;
    const from = selectedEnvironment(before, old), to = selectedEnvironment(after, next);
    const switched = from && to && from.id !== to.id;
    if (!switched && JSON.stringify(old) === JSON.stringify(next)) continue;
    const owned = (kind, items = []) => new Set(items.filter((item) => created.has(kind, old, item)).map((item) => item.id));
    const mine = owned("request", old.requests), environments = owned("environment", old.environments);
    // All of it its own: nothing of the person can change.
    if (mine.size === (old.requests || []).length && environments.size === (old.environments || []).length && created.has("collection", old, old)) continue;
    const inherited = inheritedChanges(old, next, mine);
    const was = destinations(old, before), now = destinations(next, after);
    const moves = new Map(), values = new Map();
    const compare = (a, b) => {
      if (!a || !b) return;
      // What cannot be worked out may be anywhere, so it is never the same as before.
      const sameText = () => JSON.stringify([a.values, [...a.parameters], a.head]) === JSON.stringify([b.values, [...b.parameters], b.head]);
      if (a.origin !== b.origin || (b.origin === UNCLEAR && !sameText())) {
        const id = JSON.stringify([a.origin, b.origin]);
        if (!moves.has(id)) moves.set(id, { before: a.origin, after: b.origin, requests: new Set(), environments: new Set() });
        moves.get(id).requests.add(a.name);
        moves.get(id).environments.add(b.environment);
      }
      if (seen.has(a.values) && seen.get(a.values).has(b.values) && !b.parameters.size && !a.parameters.size) return;
      seen.set(a.values, (seen.get(a.values) || new Set()).add(b.values));
      for (const name of Object.keys(a.values)) {
        const x = valueOf(a, name), y = valueOf(b, name);
        if (x !== "" && x !== y) values.set(JSON.stringify([name, x, y]), { name, before: x, after: y, environment: b.environment });
      }
    };
    const seen = new Map();
    for (const [id, item] of was) {
      if (mine.has(item.requestId)) continue;
      // An environment an AI tool made is its own until the person's requests use it.
      if (environments.has(item.environmentId) && item.environmentId !== from?.id && item.environmentId !== to?.id) continue;
      compare(item, now.get(id));
      if (switched && item.environmentId === from.id) {
        const [, ...rest] = JSON.parse(id);
        compare(item, now.get(JSON.stringify([to.id, ...rest])));
      }
    }
    // A login that was not there before is a new place these requests send to. One in
    // a new environment is not, where the person's own ones send the same to it already.
    const existed = new Set((old.requests || []).map((item) => item.id));
    const known = new Set([...was.values()].filter((item) => item.part && !environments.has(item.environmentId))
      .map((item) => JSON.stringify([item.requestId, item.part, item.origin])));
    const had = new Set((old.environments || []).map((item) => item.id));
    const sameLogin = (item) => !had.has(item.environmentId) && item.origin !== UNCLEAR && known.has(JSON.stringify([item.requestId, item.part, item.origin]));
    for (const [id, item] of now)
      if (item.part && !was.has(id) && !sameLogin(item) && existed.has(item.requestId) && !mine.has(item.requestId)) compare({ ...item, origin: "" }, item);
    if (moves.size || values.size || switched || inherited.length)
      effects.push({ collection: next, inherited, moves: [...moves.values()], values: [...values.values()], switched: switched ? { before: from.name, after: to.name } : null });
  }
  return effects;
}

// Puts what a change does into the question of the tool, or makes one.
// `shows`: the variables the tool already describes itself.
function withEffects({ shows = [], ...asked }, effects, { trusted = () => false, mask = (value) => value } = {}) {
  const question = asked.kind ? asked : null;
  if (!effects.length) return question;
  const lines = [], details = [], also = [];
  let address = "", title = "";
  for (const { collection, moves, values, switched, inherited } of effects) {
    if (switched) {
      also.push("environment");
      lines.push(tr`환경: ${short(switched.before)} → ${short(switched.after)}`);
      title = tr`${short(switched.after)} 환경을 쓸까요?`;
    }
    if (values.length) also.push("environment");
    const rest = values.filter((item) => !shows.includes(item.name));
    if (rest.length) {
      const names = [...new Set(rest.map((item) => item.name))];
      title ||= tr`변수 값을 바꿀까요?`;
      lines.push(tr`값이 바뀌는 변수: ${names.slice(0, SHOWN).map((name) => short(name)).join(", ")}${names.length > SHOWN ? " …" : ""}`);
      details.push(...rest.slice(0, 50).map(({ name, before, after, environment }) =>
        `${short(name)}${environment ? ` (${short(environment)})` : ""}\n- ${shownBefore(name, before)}\n+ ${after === "" ? tr("(없음)") : short(mask(after), 200)}`));
    }
    if (inherited.length) {
      also.push("collection");
      const names = [...new Set(inherited.flatMap(({ requests }) => requests))];
      title ||= tr`요청이 물려받는 헤더나 인증을 바꿀까요?`;
      lines.push(tr`물려받는 헤더나 인증이 달라지는 요청: ${names.slice(0, SHOWN).map((name) => short(name)).join(", ")}${names.length > SHOWN ? " …" : ""}`);
      details.push(...inherited.slice(0, 20).map((item) => [
        `${tr`요청 ${item.requests.length}개`}: ${item.requests.slice(0, 3).map((name) => short(name, 40)).join(", ")}`,
        ...item.lines.slice(0, 40).map(({ sign, header, auth }) => `${sign} ${auth ? `Auth ${mask(authText(auth))}`
          : Object.entries(redactHeaders(mask({ [header[0]]: header[1] }))).map(([name, value]) => `${short(name)}: ${short(value, 200)}`).join("")}`),
      ].join("\n")));
    }
    if (moves.length) {
      also.push("address");
      title = tr`요청이 가는 주소를 바꿀까요?`;
      address ||= moves.find((move) => move.after && move.after !== UNCLEAR)?.after || "";
      if (moves.some((move) => move.after && !trusted(collection.id, move.after))) lines.push(tr("이 컬렉션에서 처음 쓰는 주소가 있어요."));
      if (moves.some((move) => move.after === UNCLEAR)) lines.push(tr("어디로 가는지 확인할 수 없는 요청이 있어요."));
      const shown = (origin) => origin === UNCLEAR ? tr("(확인할 수 없음)") : origin || tr("(없음)");
      // The person has to see every address, so they come first in the details.
      details.unshift(...moves.map(({ before, after, requests, environments }) =>
        `${tr`쓰는 곳 ${requests.size}개`}: ${[...requests].slice(0, 3).map((name) => short(name, 40)).join(", ")} (${[...environments].slice(0, 3).map((name) => short(name, 40)).join(", ")})\n- ${shown(before)}\n+ ${shown(after)}`));
    }
    if (!question) lines.push(tr`컬렉션: ${short(collection.title)}`);
  }
  const detail = [details.join("\n\n"), question?.detail].filter(Boolean).join("\n\n");
  const kinds = [...new Set(also)];
  // An address is the most important part, so its kind names the question.
  const kind = kinds.includes("address") && question?.kind !== "delete" ? "address" : question?.kind || kinds[0];
  return {
    ...question, kind, title: kind === "address" ? title : question?.title || title, address: question?.address || address,
    lines: [...(question?.lines || []), ...lines], detail, also: [...new Set([...kinds, ...(question ? [question.kind] : [])])],
  };
}

module.exports = { effectsOf, withEffects };
