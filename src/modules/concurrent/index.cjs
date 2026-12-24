"use strict";

const { availableParallelism } = require("node:os");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { createCapture, multipartForm, readAnswer, readyRequest } = require("../runner/index.cjs");
const { tokenMask } = require("../mcp/redact.cjs");
const { resolveRequestTarget } = require("../runner/request.cjs");
const { requestError } = require("../runner/errors.cjs");
const { withCookieJar } = require("../realtime/index.cjs");
const { explainOff } = require("../env/active.mjs");
const { language, tr } = require("../../i18n.mjs");
const { isLocal, readOptions, valuesFor } = require("./options.mjs");
const { readRows } = require("./data.mjs");

// Sends one saved request many times at once. Here the requests are made ready: variables,
// scripts, cookies and the question where they go. worker.cjs sends them.
//
// Nothing one of them does reaches another: each starts from the same variables and cookies,
// and what a script or an answer sets is gone when that request is over.
// Each script runs in a thread of its own with a time limit: more of them would only make each slower.
const SCRIPTS_AT_ONCE = Math.max(2, Math.min(6, availableParallelism()));
const KEPT_RUNS = 6, KEPT_PLANS = 8, LOG_LINES = 100, MOST_BODIES = 200 * 1024 * 1024, MOST_WAITING = 64 * 1024 * 1024;
const OVER = new Set(["done", "stopped", "failed"]);

const place = (method, url) => `${method} ${new URL(url).origin}`;
const whole = (method, url) => place(method, url) + new URL(url).pathname;
// http.request() would say this too late: when others are on their way already.
function checkHeaders(headers, url) {
  try {
    for (const [name, value] of Object.entries(headers)) { http.validateHeaderName(name); http.validateHeaderValue(name, value); }
  } catch { throw requestError(Error("invalid header value"), { url }); }
}
const once = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };

// limit(work): at most `count` of them at a time, in order.
function createPool(count) {
  const line = [];
  let running = 0;
  const go = () => {
    while (running < count && line.length) {
      const { work, resolve } = line.shift();
      running++;
      resolve(Promise.resolve().then(work).finally(() => { running--; go(); }));
    }
  };
  return (work) => new Promise((resolve) => { line.push({ work, resolve }); go(); });
}

// sender: createSender(). through({ method, url }): where our own Mock server passes a request
// on, "" when it answers itself, null when the address is not the Mock server.
// proxyFor(url): Chromium's answer. defaults(): headers the app's other requests carry.
// person(sent): the check on where a request of the person goes.
function createConcurrent({ sender, resolveFile, cookies, defaults = () => ({}), through = () => null, proxyFor = async () => "DIRECT", person = async () => {}, emit = () => {}, timeoutMs }) {
  const runs = new Map(), plans = new Map(); // What was asked about and may be started, once.
  let current = null;

  async function read({ request, environment, collection, interceptors = {}, options, rows = [] }, agent) {
    if ((request?.type || "http") !== "http") throw Error(tr("HTTP 요청만 동시에 보낼 수 있어요."));
    const base = await sender.resolved(request, environment, collection, { agent });
    return { ...base, extract: request.extract, options: readOptions(options), rows: readRows(rows), interceptors, name: request.name || "", jars: new Map() };
  }
  const variablesFor = (job, index) => ({ ...job.variables, ...valuesFor(index, job.rows) });
  // Read once for each address: the question and the sending see the same ones.
  const cookiesOf = (job, url) => { const { origin, pathname } = new URL(url); return once(job.jars, origin + pathname, () => cookies(url)); };
  const hasScript = (job, part) => job.interceptors.enabled === true && !!String(job.interceptors[part] || "").trim();

  // Where they go: one entry for each method and server. `sends` has { method, url, count }.
  function targetsOf(sends) {
    const targets = new Map();
    for (const { method, url, count = 1 } of sends) {
      const to = new URL(url), key = place(method, url), passed = through({ method, url });
      const found = targets.get(key) || { method, origin: to.origin, path: to.pathname, paths: new Set(), count: 0, local: true, passedTo: "" };
      found.paths.add(to.pathname);
      found.count += count;
      if (passed) found.passedTo = new URL(passed).origin;
      if (!isLocal(passed || url)) found.local = false;
      targets.set(key, found);
    }
    return [...targets.values()].map(({ paths, ...target }) => ({ ...target, paths: paths.size }));
  }

  // Where the requests will go, without sending anything. start() sends what was read here:
  // whatever changes while somebody reads the question does not change what they agreed to.
  // A script may choose the address, so it runs once for the first request. When it leaves
  // that alone, each has to keep its own path; otherwise all have to go to the same server.
  // agent: the checks for an AI tool, as in send.cjs.
  async function plan(asked, { agent = null } = {}) {
    const config = structuredClone(asked);
    try {
      const job = await read(config, agent), script = hasScript(job, "before");
      // The first one with everything, so that a missing value is said before the question.
      const first = await readyRequest(job.request, variablesFor(job, 0), undefined, script ? job.interceptors : {}, job.environment, createCapture());
      let sends = Array.from({ length: job.options.total }, (_, index) => (
        { method: String(job.request.method).toUpperCase(), url: resolveRequestTarget(job.request, variablesFor(job, index)).url }));
      const scriptMoves = script && whole(first.method, first.url) !== whole(sends[0].method, sends[0].url);
      if (scriptMoves) sends = [{ method: first.method, url: first.url, count: job.options.total }];
      const targets = targetsOf(sends), id = randomUUID();
      for (const { url } of sends) await cookiesOf(job, url);
      const allowed = scriptMoves ? () => place(first.method, first.url) : (index) => whole(sends[index].method, sends[index].url);
      plans.set(id, { config, job, agent, targets, scriptMoves, allowed });
      for (const old of plans.keys()) if (plans.size > KEPT_PLANS) plans.delete(old);
      return { id, ...job.options, script, scriptMoves, rows: job.rows.length, tokenFrom: job.tokenFrom, targets };
    } catch (error) {
      throw explainOff(error, config.environment);
    }
  }

  const rowOf = (index) => ({ index, state: "waiting", status: 0, sentAt: null, elapsed: null, bytes: 0, exact: -1, loose: -1, error: "", scriptError: "" });
  const view = (run) => ({ id: run.id, seq: run.seq, sent: run.sent, phase: run.phase, options: run.options, rows: run.rows, samples: run.samples, connections: run.connections,
    protocol: run.protocol, oneWrite: run.oneWrite, written: run.written, atMost: run.atMost, droppedTo: run.droppedTo, error: run.error, waitsForToken: run.waitsForToken, startedAt: run.startedAt });

  // Every event has a number, so that a page that was just opened knows which it has seen.
  const tell = (run, event) => { run.seq += 1; if (!run.agent) emit({ ...event, seq: run.seq }); };

  // id: from plan(). `agent`: whether an AI tool asks; it cannot start a person's, nor they its.
  async function start(id, { agent: byAgent = false } = {}) {
    if (current) throw Error(tr("동시 요청을 이미 보내고 있어요."));
    const planned = plans.get(String(id));
    if (!planned || !!planned.agent !== byAgent) throw Error(tr("확인한 내용이 더 남아 있지 않아요. 다시 보내요."));
    plans.delete(String(id));
    const { config, job, agent, targets } = planned;
    const run = current = { id: randomUUID(), agent: !!agent, phase: "preparing", startedAt: Date.now(), samples: {}, connections: 0, protocol: "", oneWrite: false, written: 0, atMost: 0, droppedTo: null,
      error: "", waitsForToken: false, hide: (text) => text, stop: new AbortController(), reading: new Map(), options: job.options,
      seq: 0, went: [], sent: { targets, environment: config.environment?.name || "" }, collectionId: config.collection?.id || "", requestId: config.request.id || "",
      rows: Array.from({ length: job.options.total }, (_, index) => rowOf(index)) };
    try {
      for (const origin of new Set(targets.map((target) => target.origin)))
        if (!/^\s*DIRECT\b/i.test(await proxyFor(origin) || "DIRECT")) throw Error(tr`${origin} 주소는 프록시를 거쳐요. 프록시를 거치는 동시 요청은 아직 지원하지 않아요.`);
      // An AI tool hears at once when it has to ask. A person sees it in the results, and can stop it.
      if (agent) await authorize(run, job);
      run.waitsForToken = !!job.authorize && !!job.tokenFrom && !run.tokens;
      runs.set(run.id, run);
      for (const [id, old] of runs) if (runs.size > KEPT_RUNS && old !== run) { old.worker?.terminate(); runs.delete(id); }
      run.over = send(run, planned).catch((error) => finish(run, "failed", error));
    } catch (error) {
      current = null;
      throw explainOff(error, config.environment);
    }
    return view(run);
  }

  // One token for all of them, before anything else of the run happens.
  async function authorize(run, job) {
    if (run.tokens || !job.authorize) return;
    run.tokens = await job.authorize(run.stop.signal);
    run.hide = tokenMask(run.tokens);
  }

  function finish(run, phase, error = null) {
    if (OVER.has(run.phase)) return;
    run.phase = phase;
    const went = run.went.filter((_, index) => ["done", "lost"].includes(run.rows[index].state));
    if (went.length) run.sent = { ...run.sent, targets: targetsOf(went) };
    run.approval = error?.approval;
    run.error = error ? run.hide(error.message) : "";
    run.waitsForToken = false;
    for (const row of run.rows) if (row.state === "waiting") row.state = "unsent";
    if (current === run) current = null;
    run.finished?.();
    tell(run, view(run));
  }

  async function send(run, { config, job, agent, scriptMoves, allowed }) {
    const beforeSend = agent?.beforeSend;
    const { signal } = run.stop, { total, concurrency, mode } = job.options;
    try { await authorize(run, job); } catch (error) { if (!signal.aborted) throw error; }
    if (signal.aborted) return finish(run, "stopped");
    if (run.waitsForToken) {
      run.waitsForToken = false;
      tell(run, { id: run.id, phase: run.phase, waitsForToken: false });
    }
    const complete = hasScript(job, "after") || Object.keys(job.extract || {}).length > 0;
    const worker = run.worker = new Worker(path.join(__dirname, "worker.cjs"), { workerData: { mode, concurrency, whole: complete, language: language(), timeoutMs, tokens: run.tokens } });
    const files = new Map(), kept = new Map(), pool = createPool(SCRIPTS_AT_ONCE), readers = createPool(SCRIPTS_AT_ONCE);
    let door = Promise.resolve(), bodies = 0, fed = 0, left = 0, scripts = 0, waiting = 0, wake = () => {}, wireOver, wireError = null, loaded = false, gone = false;
    const sending = new Promise((resolve) => { wireOver = (error) => { gone = true; resolve(error); wake(); }; });
    const handed = new Set(); // What the thread may have sent.
    const progress = (part = {}) => { if (!OVER.has(run.phase)) tell(run, { id: run.id, phase: run.phase, ...part }); };

    worker.on("message", (message) => {
      if (message.type === "progress") {
        for (const [index, part] of Object.entries(message.rows)) Object.assign(run.rows[index], part);
        for (const sample of message.samples) run.samples[sample.exact] = sample;
        if (message.connections !== undefined) run.connections = message.connections;
        progress({ changed: Object.fromEntries(Object.keys(message.rows).map((index) => [index, run.rows[index]])), samples: Object.fromEntries(message.samples.map((sample) => [sample.exact, sample])), connections: run.connections });
      } else if (message.type === "ready") loaded = true;
      else if (message.type === "sent") { left++; wake(); }
      else if (message.type === "answer") {
        const size = message.response.body?.length || 0;
        scripts++;
        waiting += size;
        readers(() => afterwards(message)).finally(() => { scripts--; waiting -= size; wake(); });
      } else if (message.type === "read") {
        run.reading.get(message.id)?.(message.value);
        run.reading.delete(message.id);
      } else if (message.type === "failed") {
        console.error("concurrent requests failed", message.error);
        wireError = Error(tr("보내는 중에 문제가 생겨서 멈췄어요. 요청의 주소와 헤더를 확인하고 다시 보내요."));
      }
      else if (message.type === "over") {
        Object.assign(run, { protocol: message.protocol, connections: message.connections, oneWrite: message.oneWrite, written: message.written, atMost: message.atMost, droppedTo: message.droppedTo });
        wireOver();
      }
    });
    // Without a word that it was done. Whatever it had may have reached the server.
    const lose = () => {
      if (gone) return;
      const error = Error(tr("보내던 작업이 갑자기 끝나서 멈췄어요. 이미 보낸 요청은 서버에서 처리됐을 수 있어요."));
      for (const row of run.rows)
        if (row.state === "sent" || (row.state === "waiting" && loaded && handed.has(row.index))) Object.assign(row, { state: "lost", error: error.message });
      wireOver(error);
    };
    worker.on("error", (error) => { console.error("concurrent requests failed", error); }); // "exit" follows, after every message.
    worker.on("exit", () => {
      lose();
      for (const resolve of run.reading.values()) resolve(null);
      run.reading.clear();
      run.gone = true;
    });
    signal.addEventListener("abort", () => { worker.postMessage({ type: "stop" }); wake(); }, { once: true });

    async function afterwards({ index, response }) {
      const { p, variables, captured } = kept.get(index);
      kept.delete(index);
      if (signal.aborted) return;
      const { scriptError } = await readAnswer({ extract: job.extract }, p, response, variables, signal, job.interceptors, job.environment, captured);
      if (signal.aborted) return;
      worker.postMessage({ type: "note", index, note: { logs: captured.logs.slice(0, LOG_LINES), scriptError: scriptError || "" } });
      if (!scriptError) return;
      run.rows[index].scriptError = run.hide(scriptError);
      progress({ changed: { [index]: run.rows[index] } });
    }

    // A script takes longer than many servers: made ready while sending, it would hold the
    // others back and fewer than `concurrency` would be under way.
    const ahead = mode === "race" || hasScript(job, "before"), prepared = new Map();
    async function ready(index) {
      const variables = variablesFor(job, index), captured = createCapture();
      const p = await readyRequest(job.request, variables, signal, job.interceptors, job.environment, captured);
      if (allowed(index) !== (scriptMoves ? place : whole)(p.method, p.url))
        throw Object.assign(Error(tr`확인한 곳이 아닌 ${whole(p.method, p.url)}(으)로 가려고 해서 보내지 않았어요.`), { moved: true });
      // One after the other: the first question answers for the rest.
      door = door.then(() => beforeSend ? beforeSend(p) : person({ ...p, collection: config.collection, request: config.request, environment: config.environment }));
      await door;
      const item = { index, url: p.url, method: p.method, ...await bytesOf(p) };
      checkHeaders(item.headers, p.url);
      if (scriptMoves) run.went[index] = { method: p.method, url: p.url };
      bodies += item.body.length;
      if (ahead && bodies > MOST_BODIES) throw Error(tr("한꺼번에 보낼 본문이 모두 200MB를 넘어요. 개수를 줄여요."));
      if (complete) kept.set(index, { p, variables, captured });
      signal.throwIfAborted();
      if (mode === "steady" && ahead) prepared.set(index, item);
      else {
        if (mode === "steady") handed.add(index);
        worker.postMessage({ type: "add", item });
      }
      if (captured.logs.length) worker.postMessage({ type: "note", index, note: { logs: captured.logs.slice(0, LOG_LINES) } });
    }

    // One of many that could not be made ready. False when it is about all of them.
    function missed(index, error) {
      if (signal.aborted || error.moved || error.approval) return false;
      run.rows[index] = { ...run.rows[index], state: "failed", error: run.hide(error.message) };
      progress({ changed: { [index]: run.rows[index] } });
      return true;
    }

    async function bytesOf(p) {
      const form = await multipartForm(p.body, (id, part) => once(files, id, () => resolveFile(id, part)));
      let body = Buffer.alloc(0), type = "";
      if (typeof form === "string") [body, type] = [Buffer.from(form), "text/plain;charset=UTF-8"];
      else if (form !== undefined && form !== null) {
        const encoded = new Response(form);
        [body, type] = [Buffer.from(await encoded.arrayBuffer()), encoded.headers.get("content-type") || ""];
      }
      let headers = { ...p.headers };
      const has = (name) => Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
      for (const [name, value] of Object.entries({ ...defaults(), ...(type ? { "Content-Type": type } : {}) })) if (!has(name)) headers[name] = value;
      const stored = await cookiesOf(job, p.url);
      if (!has("cookie") && stored.length) headers.Cookie = stored.map(({ name, value }) => `${name}=${value}`).join("; ");
      else headers = await withCookieJar(headers, async () => stored) || headers;
      return { headers, body };
    }

    if (ahead) {
      let count = 0;
      try {
        await Promise.all(run.rows.map(({ index }) => pool(async () => {
          signal.throwIfAborted();
          await ready(index).catch((error) => { if (mode === "race" || !missed(index, error)) throw error; });
          count++;
          if (count % 10 === 0) progress({ prepared: count });
        })));
      } catch (error) {
        // All at once means all of them or none: with one missing it would be another test.
        if (!signal.aborted) { run.stop.abort(); await sending; throw error; }
      }
    }
    if (mode === "race") {
      if (!signal.aborted) { run.phase = "sending"; progress(); for (const { index } of run.rows) handed.add(index); worker.postMessage({ type: "go" }); }
    } else {
      run.phase = "sending";
      progress();
      let trouble = null;
      while (fed < total && !signal.aborted && !trouble && !gone) {
        if (fed - left >= concurrency * 2 || waiting > MOST_WAITING) {
          await new Promise((resolve) => { wake = resolve; });
          continue;
        }
        const batch = [];
        for (const room = Math.min(total - fed, concurrency * 2 - (fed - left), SCRIPTS_AT_ONCE); batch.length < room;) batch.push(fed++);
        if (ahead) {
          for (const index of batch) {
            if (prepared.has(index)) { handed.add(index); worker.postMessage({ type: "add", item: prepared.get(index) }); }
            else left++;
            prepared.delete(index);
          }
          continue;
        }
        await Promise.all(batch.map((index) => ready(index).catch((error) => {
          if (signal.aborted) return;
          if (missed(index, error)) left++;
          else trouble ||= error;
        })));
      }
      if (trouble) { run.stop.abort(); await sending; throw trouble; }
      if (!signal.aborted) worker.postMessage({ type: "go" });
    }
    const broken = await sending;
    if (!signal.aborted && (broken || wireError)) throw broken || wireError;
    while (scripts && !signal.aborted) await new Promise((resolve) => { wake = resolve; });
    finish(run, signal.aborted ? "stopped" : "done");
  }

  const find = (id) => {
    const run = runs.get(String(id));
    if (!run) throw Error(tr("이 결과는 더 남아 있지 않아요. 다시 보내요."));
    return run;
  };
  return {
    plan, start,
    stop(id) { const run = runs.get(String(id)); run?.stop.abort(); return !!run; },
    stopAgent() { if (current?.agent) current.stop.abort(); },
    view: (id) => view(find(id)),
    // The person's run that is under way, for a page that was opened again.
    current() {
      if (!current || current.agent || !runs.has(current.id)) return null;
      return { collectionId: current.collectionId, requestId: current.requestId, run: view(current) };
    },
    approvalOf: (id) => find(id).approval,
    // Resolves when the run is over, or after `ms`.
    async wait(id, ms = Infinity) {
      const run = find(id);
      if (OVER.has(run.phase)) return view(run);
      let timer;
      await Promise.race([run.over, ...(Number.isFinite(ms) ? [new Promise((resolve) => { timer = setTimeout(resolve, ms); })] : [])]);
      clearTimeout(timer);
      return view(run);
    },
    // One request of a run and its answer, whole.
    item(id, index) {
      const run = find(id), row = run.rows[index];
      if (!row) throw Error(tr("이 결과는 더 남아 있지 않아요. 다시 보내요."));
      if (run.gone || !run.worker) return { ...row, request: null, response: null };
      return new Promise((resolve) => {
        const ask = randomUUID();
        run.reading.set(ask, (value) => resolve({ ...row, logs: [], ...value, scriptError: row.scriptError }));
        run.worker.postMessage({ type: "read", id: ask, index });
      });
    },
    busy: () => !!current,
    close() {
      for (const run of runs.values()) { run.stop.abort(); run.worker?.terminate(); }
      runs.clear();
      plans.clear();
      current = null;
    },
  };
}

module.exports = { createConcurrent };
