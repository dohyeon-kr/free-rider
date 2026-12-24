"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { tr } = require("../../i18n.mjs");
const { parseEnv, mergeVariableScopes } = require("../env/index.cjs");
const { activeValues, VARIABLE } = require("../env/active.mjs");
const { rows, effectiveRequest } = require("../runner/context.cjs");
const { requestFileType, MAX_REQUEST_FILE_BYTES } = require("../runner/file-type.cjs");
const { isMultipartBody } = require("../runner/index.cjs");
const { valuesFor } = require("../concurrent/options.mjs");
const { parseCollectionFile } = require("../workspace/collection-file.cjs");
const { normalize } = require("../../ui/model.js");
const { rides, executionSteps } = require("../../ui/run-plan.mjs");
const { UsageError, VARIABLE_PREFIX } = require("./options.cjs");

const COLLECTION_FILE = "open-api.collection.json"; // What the app writes into a Git folder.

async function readText(filename) {
  try {
    return await fs.readFile(filename, "utf8");
  } catch (error) {
    throw new UsageError(error.code === "ENOENT" ? tr`파일이 없어요: ${filename}` : tr`파일을 읽지 못했어요: ${filename} (${error.code || error.message})`);
  }
}
async function readCollection(filename) {
  const folder = await fs.stat(filename).then((stat) => stat.isDirectory(), () => false);
  const text = await readText(folder ? path.join(filename, COLLECTION_FILE) : filename);
  let collection;
  try {
    collection = parseCollectionFile(text);
  } catch (error) {
    throw new UsageError(error.message);
  }
  return normalize(collection);
}

// By name, or by id where two have the same name.
function choose(list, wanted, { missing, several, option }) {
  const names = list.map(({ name }) => `\n  ${name}`).join("");
  const found = list.filter(({ id }) => id === wanted), named = list.filter(({ name }) => name === wanted);
  const matches = found.length ? found : named;
  if (!matches.length) throw new UsageError(missing + names);
  if (matches.length > 1) throw new UsageError(several + matches.map(({ id }) => `\n  ${option} ${id}`).join(""));
  return matches[0];
}
function chooseRide(collection, wanted) {
  const before = new Map((Array.isArray(collection.rides) ? collection.rides : []).map((ride) => [ride?.id, ride?.steps?.length || 0]));
  const list = rides(collection);
  if (wanted === undefined && list.length > 1)
    throw new UsageError(tr("코스가 여러 개예요. --ride로 하나를 골라요.") + list.map(({ name }) => `\n  ${name}`).join(""));
  const ride = wanted === undefined ? list[0] : choose(list, wanted, {
    missing: tr`코스를 찾지 못했어요: ${wanted}. 이 파일에 있는 코스:`,
    several: tr`이름이 같은 코스가 여러 개예요: ${wanted}. id로 골라요.`, option: "--ride",
  });
  const steps = executionSteps(collection, ride.id);
  // Passing without a request sent would look like everything works.
  if (!steps.length) throw new UsageError(tr`${ride.name} 코스에 실행할 요청이 없어요.`);
  return { ride, steps, dropped: Math.max(0, (before.get(ride.id) || 0) - steps.length) };
}
function chooseEnvironment(collection, wanted) {
  const list = collection.environments;
  const found = wanted === undefined ? list.find(({ id }) => id === collection.defaultEnvironment) || list[0] : choose(list, wanted, {
    missing: tr`환경을 찾지 못했어요: ${wanted}. 이 파일에 있는 환경:`,
    several: tr`이름이 같은 환경이 여러 개예요: ${wanted}. id로 골라요.`, option: "--env",
  });
  return structuredClone(found);
}

// A saved file holds the names of environment variables, never their values.
// Returns those that have to stay hidden: what came in through the environment
// of this process or a file.
async function fillVariables({ collection, environment, varsFile, fromProcess, typed }) {
  const secret = [...(varsFile ? Object.entries(parseEnv(await readText(varsFile))) : []), ...fromProcess];
  const given = new Map([...secret, ...typed]);
  for (const [name, value] of given) environment.values[name] = value;
  if (environment.disabled) environment.disabled = environment.disabled.filter((name) => !given.has(name));
  // A secret typed into a request's own variable was left out of the file too,
  // and the empty one there would count more than the environment.
  for (const request of collection.requests)
    for (const row of Array.isArray(request.vars) ? request.vars : [])
      if (row?.value === "" && given.has(row.key)) row.value = given.get(row.key);
  return [...new Map(secret)].map(([name, value]) => ({ name, value }));
}

// Names that are used and have no value, and that no earlier step seems to set.
function emptyVariables(collection, environment, steps) {
  const scripts = collection.interceptors.enabled ? collection.interceptors.before + collection.interceptors.after : "";
  const known = new Set(), empty = new Set();
  for (const { request } of steps) {
    const { request: { url, query, headers, body, form, authConfig }, vars, scopedVars } = effectiveRequest(collection, request);
    const values = { ...valuesFor(0), ...mergeVariableScopes(vars, activeValues(environment), scopedVars) }, // As in send.cjs.
      parameters = new Set(rows(query).map(([key]) => key));
    for (const [, name] of JSON.stringify([url, rows(query), rows(headers), body, rows(form), authConfig]).matchAll(VARIABLE)) {
      const key = name.trim();
      if (String(values[key] ?? "") === "" && !known.has(key) && !parameters.has(key) && !scripts.includes(key)) empty.add(key);
    }
    for (const key of Object.keys(request.extract || {})) known.add(key);
  }
  return [...empty];
}

// The app asks for files again each time it starts, so they are not in the collection.
// Returns what finds the file for a part of the request that is being sent.
async function attachments(steps, given) {
  const files = new Map(given), needed = new Map(), missing = new Set();
  for (const { request } of steps) {
    if (request.bodyType !== "multipart") continue;
    let body = null;
    try { body = JSON.parse(request.body || "{}"); } catch { continue; } // Sending says what is wrong with it.
    if (!isMultipartBody(body)) continue;
    for (const part of body.parts.filter((item) => item?.kind === "file" && item.enabled !== false)) {
      const key = [`${request.name}/${part.key}`, part.key].find((name) => files.has(name));
      if (key) needed.set(`${request.id} ${part.id}`, files.get(key));
      else missing.add(part.key);
    }
  }
  if (missing.size) throw new UsageError(tr("붙일 파일이 필요해요. 이렇게 적어요:") + [...missing].map((key) => `\n  --file ${key}=<${tr("경로")}>`).join(""));
  for (const filename of needed.values()) {
    const stat = await fs.stat(filename).catch(() => null);
    if (!stat?.isFile()) throw new UsageError(tr`파일이 없어요: ${filename}`);
    if (stat.size > MAX_REQUEST_FILE_BYTES) throw new UsageError(tr("첨부 파일은 각각 25MB 이하여야 합니다."));
  }
  return async (request, partId) => {
    const filename = needed.get(`${request.id} ${partId}`);
    return filename && { data: await fs.readFile(filename), name: path.basename(filename), type: requestFileType(filename) };
  };
}

function notesOf({ dropped, empty }) {
  return [
    ...(dropped ? [tr`지워졌거나 HTTP가 아닌 요청 ${dropped}개는 코스에서 빼고 실행해요.`] : []),
    ...(empty.length ? [tr`값이 빈 변수가 있어요: ${empty.join(", ")}. --env-var나 ${VARIABLE_PREFIX}<이름>으로 넣어요.`] : []),
  ];
}

module.exports = { readCollection, chooseRide, chooseEnvironment, fillVariables, emptyVariables, attachments, notesOf };
