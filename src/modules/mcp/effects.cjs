"use strict";

const { tr } = require("../../i18n.mjs");
const { short } = require("./approvals.cjs");
const { destinations } = require("./origins.cjs");
const { hiddenValue } = require("./redact.cjs");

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

// created: what AI tools made themselves since the app started.
function effectsOf(before, after, created) {
  const effects = [];
  for (const old of before.collections || []) {
    const next = (after.collections || []).find((item) => item.id === old.id);
    if (!next || created.has("collection", old.id)) continue;
    const from = selectedEnvironment(before, old), to = selectedEnvironment(after, next);
    const switched = from && to && from.id !== to.id;
    if (!switched && JSON.stringify(old) === JSON.stringify(next)) continue;
    const was = destinations(old, before), now = destinations(next, after);
    const moves = new Map(), values = new Map();
    const compare = (a, b) => {
      if (!a || !b) return;
      if (a.origin !== b.origin) {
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
      if (item.requestId && created.has("request", item.requestId)) continue;
      // An environment an AI tool made is its own until the person's requests use it.
      if (created.has("environment", item.environmentId) && item.environmentId !== from?.id && item.environmentId !== to?.id) continue;
      compare(item, now.get(id));
      if (switched && item.environmentId === from.id) {
        const [, ...rest] = JSON.parse(id);
        compare(item, now.get(JSON.stringify([to.id, ...rest])));
      }
    }
    if (moves.size || values.size || switched)
      effects.push({ collection: next, moves: [...moves.values()], values: [...values.values()], switched: switched ? { before: from.name, after: to.name } : null });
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
  for (const { collection, moves, values, switched } of effects) {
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
    if (moves.length) {
      also.push("address");
      title = tr`요청이 가는 주소를 바꿀까요?`;
      address ||= moves.find((move) => move.after)?.after || "";
      if (moves.some((move) => move.after && !trusted(collection.id, move.after))) lines.push(tr("이 컬렉션에서 처음 쓰는 주소가 있어요."));
      // The person has to see every address, so they come first in the details.
      details.unshift(...moves.map(({ before, after, requests, environments }) =>
        `${tr`쓰는 곳 ${requests.size}개`}: ${[...requests].slice(0, 3).map((name) => short(name, 40)).join(", ")} (${[...environments].slice(0, 3).map((name) => short(name, 40)).join(", ")})\n- ${before || tr("(없음)")}\n+ ${after || tr("(없음)")}`));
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
