"use strict";

const net = require("node:net");
const { tr } = require("../../i18n.mjs");
const { createOAuth } = require("../auth/oauth.cjs");
const { TokenStore } = require("../auth/token-store.cjs");
const { EnvironmentStore } = require("../env/index.cjs");
const { REDACTED, createMasker, redactNetworkEntry, redactText } = require("../mcp/redact.cjs");
const { createMockServer } = require("../mock/server.cjs");
const { rideSteps } = require("../runner/ride.mjs");
const { readyToSend } = require("../runner/ready.mjs");
const { createSender } = require("../runner/send.cjs");
const { DEFAULT_MOCK_UPSTREAM } = require("../../ui/mock-upstream.mjs");
const { resolveRideUpstream, routeRideThroughMockProxy } = require("../../ui/ride-proxy.mjs");
const { createCookieJar } = require("./cookies.cjs");
const { UsageError } = require("./options.cjs");

// Every value that has to stay hidden, as it becomes known while the Ride goes on.
function createSecrets(given) {
  const found = new Map();
  let mask = null;
  const add = (value, label) => {
    if (String(value).length < 3 || found.has(value)) return;
    found.set(value, label);
    mask = null;
  };
  for (const { name, value } of given) add(value, `{{${name}}}`);
  return {
    add: (hidden) => { for (const [value, label] of hidden) add(value, label); },
    hide(value) {
      mask ||= createMasker([...found].map(([secret, label]) => ({ value: secret, label })));
      // More secret text than can be looked for: better no text than an unchecked one.
      return mask.tooMuch ? "" : mask(value);
    },
  };
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
// The app sends these Courses through its Mock server, so they get one here too.
// Sending them straight to the real server would be another test.
async function throughMock({ collection, environment, ride, steps }) {
  if (!ride.useMockProxy && !ride.mockScenarioId) return { steps, stop: async () => {} };
  const mock = createMockServer();
  try {
    if (ride.mockScenarioId && !collection.mock.scenarios.some(({ id }) => id === ride.mockScenarioId))
      throw new UsageError(tr("코스에 연결된 Mock 시나리오가 삭제되었습니다."));
    const { url } = await mock.start({
      port: await freePort(), upstream: DEFAULT_MOCK_UPSTREAM, environmentId: environment.id,
      collection: { ...collection, environments: [environment] },
    });
    mock.selectScenario(ride.mockScenarioId);
    const upstream = resolveRideUpstream(DEFAULT_MOCK_UPSTREAM, environment);
    return { steps: steps.map((step) => ({ ...step, request: routeRideThroughMockProxy(step.request, { url, upstream }) })), stop: () => mock.stop() };
  } catch (error) {
    await mock.stop();
    if (error instanceof UsageError) throw error;
    throw new UsageError(tr`Mock Proxy로 실행할 수 없어요. ${error.message}`);
  }
}

// There is no Auth tab here, and the token is a new one already.
const forTerminal = (line) => line === tr("서버가 토큰을 받지 않았어요. Auth 탭에서 토큰을 새로 받아요.")
  ? tr("서버가 토큰을 받지 않았어요. Client ID, Scope, Audience가 맞는지 확인해요.") : line;

// Sends the steps of a Ride with the code the app sends them with. What is
// different is only what surrounds it: Node instead of a browser engine, tokens
// and cookies that end with the Ride, and nobody there to log in.
async function runRide({ collection, environment, ride, steps, given, fileFor, userAgent, signal, onStep = () => {} }) {
  const secrets = createSecrets(given), jar = createCookieJar({ userAgent });
  const plain = createCookieJar({ userAgent }); // The token request gets none of the cookies.
  const oauth = createOAuth({
    store: new TokenStore(),
    fetcher: plain.send,
    openBrowser: () => { throw Error("No browser here"); },
  });
  let record = null, current = null;
  const sender = createSender({
    runtime: new EnvironmentStore(),
    resolveFile: (id) => fileFor(current, id),
    cookies: async (url) => jar.get(url),
    fetcher: jar.send,
    publish: (entry) => { record = entry; },
    oauth,
  });
  const startedAt = Date.now(), views = [];
  const mock = await throughMock({ collection, environment, ride, steps });
  try {
    await rideSteps(mock.steps, {
      stopOnFailure: ride.stopOnFailure,
      stopped: () => signal?.aborted,
      async send({ request }) {
        current = request;
        try {
          return await sender.send({ request: readyToSend(request), environment, collection, interceptors: structuredClone(collection.interceptors), signal });
        } catch (error) {
          return { status: 0, error: error.loginNeeded
            ? tr("OAuth 2.0 로그인이 필요한 요청이에요. 터미널에서는 브라우저로 로그인할 수 없으니 Grant Type을 Client Credentials로 바꾸거나, 받은 토큰을 Bearer에 변수로 넣어요.")
            : error.message };
        }
      },
      onStep({ request }, result, failed) {
        secrets.add(record.hidden);
        secrets.add(oauth.secrets().map((token) => [token, REDACTED])); // A record does not list these.
        const seen = redactNetworkEntry(record, secrets.hide);
        const view = {
          name: secrets.hide(request.name || ""), method: seen.request.method || "", url: seen.request.url || "",
          state: failed ? "failed" : "passed", status: result.status, statusText: secrets.hide(result.statusText || ""), elapsed: record.response.elapsed,
          error: result.error ? redactText(secrets.hide(result.error)) : "",
          scriptError: seen.scriptError || "", logs: (seen.logs || []).map(forTerminal), savedVariables: result.variables || [],
          ...(failed && result.status ? { body: String(seen.response.body || "") } : {}),
        };
        views.push(view);
        onStep(view, views.length);
      },
    });
  } finally {
    await mock.stop();
  }
  for (const { request } of steps.slice(views.length))
    views.push({ name: request.name || "", method: request.method || "", url: "", state: "notRun", status: 0, statusText: "", elapsed: 0, error: "", scriptError: "", logs: [], savedVariables: [] });
  // Once more: a later step may have shown that a value in an earlier one is secret.
  for (const view of views)
    for (const key of ["name", "url", "statusText", "error", "scriptError", "logs", "body"]) if (view[key]?.length) view[key] = secrets.hide(view[key]);
  const count = (state) => views.filter((view) => view.state === state).length;
  return {
    collection: secrets.hide(collection.title || ""), ride: secrets.hide(ride.name), environment: secrets.hide(environment.name || ""),
    state: count("passed") === views.length ? "passed" : signal?.aborted ? "stopped" : "failed",
    startedAt: new Date(startedAt).toISOString(), elapsed: Date.now() - startedAt,
    total: views.length, passed: count("passed"), failed: count("failed"), notRun: count("notRun"),
    steps: views,
  };
}

module.exports = { runRide };
