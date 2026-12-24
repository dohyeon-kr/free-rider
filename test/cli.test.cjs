const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { main } = require("../src/modules/cli/index.cjs");
const { shareCollection } = require("../src/modules/workspace/share.mjs");
const { setLanguage } = require("../src/i18n.mjs");

test.afterEach(() => setLanguage("ko"));

const PASSWORD = "p@ss/w0rd", CLIENT_SECRET = "client-secret-77", SESSION = "session-token-123456", ACCESS = "oauth-access-555555", COOKIE = "cookie-value-9876";
const SECRETS = [PASSWORD, encodeURIComponent(PASSWORD), CLIENT_SECRET, SESSION, ACCESS, COOKIE, Buffer.from("ci:" + CLIENT_SECRET).toString("base64")];

async function api(t, answers = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req.setEncoding("latin1")) body += chunk;
    const { pathname } = new URL(req.url, "http://x"), auth = req.headers.authorization || "";
    seen.push({ method: req.method, path: req.url, headers: req.headers, body });
    const send = (status, value, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(typeof value === "string" ? value : JSON.stringify(value)); };
    if (answers[pathname]) return answers[pathname]({ req, res, body, send });
    if (pathname === "/login") return JSON.parse(body).password === PASSWORD ? send(200, { accessToken: SESSION }, { "set-cookie": `sid=${COOKIE}; Path=/; HttpOnly` }) : send(401, {});
    if (pathname === "/me") return req.headers.cookie === `sid=${COOKIE}` && auth === `Bearer ${SESSION}` ? send(200, { name: "Mina" }) : send(401, {});
    if (pathname === "/token") return auth === "Basic " + Buffer.from("ci:" + CLIENT_SECRET).toString("base64")
      ? send(200, { access_token: ACCESS, token_type: "Bearer", expires_in: 3600 }) : send(401, { error: "invalid_client", error_description: "Got " + auth });
    if (pathname === "/report") return send(auth === `Bearer ${ACCESS}` ? 200 : 403, {});
    if (pathname === "/broken") return send(500, { error: "db down", sent: auth, cookie: req.headers.cookie, note: body });
    send(404, {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

const request = (id, method, url, more = {}) => ({ id, name: id, group: "", method, url: "{{baseUrl}}" + url, bodyType: "none", authConfig: { type: "none" }, ...more });
const login = request("Login", "POST", "/login", { bodyType: "json", body: '{"password":"{{password}}"}', extract: { accessToken: "accessToken" } });
const profile = request("Profile", "GET", "/me", { authConfig: { type: "bearer", token: "{{accessToken}}" } });
const oauth = (more) => ({ type: "oauth2", grantType: "client_credentials", tokenUrl: "{{baseUrl}}/token", clientId: "ci", password: "{{clientSecret}}", ...more });
const course = (name, steps, more = {}) => ({ id: "ride-" + name, name, stopOnFailure: true, steps: steps.map((requestId, index) => ({ id: name + index, requestId })), ...more });

// The file is written the way the app writes one for Git: without any value or secret.
async function project(t, { requests, rides, ...more }) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "free-rider-cli-test-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const collection = { id: "c", version: 3, title: "Shop", folders: [], vars: [], headers: [], authConfig: { type: "none" },
    environments: [{ id: "local", name: "Local", values: { baseUrl: "http://localhost:3000" } }, { id: "ci", name: "CI", values: { baseUrl: "http://x", password: "typed in the app", clientSecret: "typed too" } }],
    requests, rides, ...more };
  await fs.writeFile(path.join(folder, "open-api.collection.json"), JSON.stringify(shareCollection(collection)));
  return folder;
}
async function call(args, { env = {}, signal } = {}) {
  const out = { stdout: "", stderr: "" };
  const stream = (name) => ({ write: (text) => { out[name] += text; } });
  const code = await main(args, { env: { LANG: "ko_KR.UTF-8", ...env }, stdout: stream("stdout"), stderr: stream("stderr"), version: "1.2.3", signal });
  return { code, ...out };
}
const secretEnv = { FREE_RIDER_VAR_password: PASSWORD, FREE_RIDER_VAR_clientSecret: CLIENT_SECRET };
const hidesSecrets = (text) => { for (const secret of SECRETS) assert.ok(!text.includes(secret), `${secret} is in ${text}`); };

test("a passing Ride exits with 0, and variables, cookies and OAuth tokens reach the next steps", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [login, profile, request("Report", "GET", "/report", { authConfig: oauth() })], rides: [course("Smoke", ["Login", "Profile", "Report"])] });
  const { code, stdout, stderr } = await call(["run", folder, "--ride", "Smoke", "--env", "CI", "--env-var", `baseUrl=${url}`], { env: secretEnv });
  assert.equal(code, 0, stdout + stderr);
  assert.deepEqual(seen.map(({ path: address }) => address), ["/login", "/me", "/token", "/report"]);
  assert.equal(seen[0].headers["content-type"], "application/json");
  assert.equal(seen[0].headers["user-agent"], "FreeRider/1.2.3");
  assert.equal(seen[2].headers.cookie, undefined, "the token request gets no cookies");
  assert.match(stdout, /✓ 1\. Login {2}POST {2}200[\s\S]*통과 {2}3단계 가운데 통과 3/);
  assert.doesNotMatch(stdout, /\u001b/);
  hidesSecrets(stdout + stderr);
});

test("a failing step exits with 1, and all three reports say so without a secret", async (t) => {
  const { url } = await api(t);
  const broken = request("Order", "PUT", "/broken", { authConfig: { type: "bearer", token: "{{accessToken}}" }, bodyType: "text", body: `{{password}} ${encodeURIComponent(PASSWORD)}` });
  const folder = await project(t, { requests: [login, broken, profile], rides: [course("Smoke <1>", ["Login", "Order", "Profile"])] });
  const json = path.join(folder, "out/deep/result.json"), junit = path.join(folder, "out/result.xml");
  const { code, stdout, stderr } = await call(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`, "--reporter-json", json, "--reporter-junit", junit], { env: secretEnv });
  assert.equal(code, 1);
  assert.match(stdout, /✗ 2\. Order {2}PUT {2}500[\s\S]*HTTP 500 Internal Server Error[\s\S]*db down[\s\S]*- 3\. Profile {2}GET {2}실행하지 않음[\s\S]*실패 {2}3단계 가운데 통과 1 · 실패 1 · 실행 안 함 1/);
  const report = JSON.parse(await fs.readFile(json, "utf8")), xml = await fs.readFile(junit, "utf8");
  assert.deepEqual([report.formatVersion, report.state, report.total, report.passed, report.failed, report.notRun], [1, "failed", 3, 1, 1, 1]);
  assert.deepEqual(report.steps.map(({ state, status }) => [state, status]), [["passed", 200], ["failed", 500], ["notRun", 0]]);
  assert.equal(report.steps[0].body, undefined, "the body of a passing step is not in the report");
  assert.deepEqual(report.steps[0].savedVariables, ["accessToken"]);
  assert.match(report.steps[1].body, /db down.*\{\{accessToken\}\}/);
  assert.match(xml, /<testsuites name="Free Rider" tests="3" failures="1" errors="0" skipped="1"/);
  assert.match(xml, /<failure message="HTTP 500 Internal Server Error" type="HTTP 500">/);
  assert.match(xml, /Smoke &#60;1&#62;/);
  hidesSecrets(stdout + stderr + JSON.stringify(report) + xml);
});

test("a step goes on after a failure where the Course says so", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [request("Order", "GET", "/broken"), request("Other", "GET", "/ok")], rides: [course("All", ["Order", "Other"], { stopOnFailure: false })] });
  assert.equal((await call(["run", folder, "--env-var", `baseUrl=${url}`])).code, 1);
  assert.equal(seen.length, 2);
});

test("a wrong call exits with 2 and sends nothing", async (t) => {
  const { url, seen } = await api(t);
  const upload = request("Upload", "POST", "/ok", { bodyType: "multipart", body: JSON.stringify({ __freeRiderMultipart: 1, parts: [{ id: "p", kind: "file", key: "photo" }] }) });
  const folder = await project(t, { requests: [login, upload], rides: [course("One", ["Login"]), course("Two", ["Login"]), course("Empty", []), course("Upload", ["Upload"]),
    { ...course("Two", ["Login"]), id: "other" }, course("Mock", ["Login"], { mockScenarioId: "gone" })] });
  const base = ["--env-var", `baseUrl=${url}`];
  await fs.writeFile(path.join(folder, "spec.json"), '{"openapi":"3.0.0"}');
  for (const [args, message] of [
    [[], /free-rider run/],
    [["go"], /모르는 명령/],
    [["run"], /컬렉션 파일을 적어요/],
    [["run", folder, "--nope"], /모르는 옵션이에요: --nope/],
    [["run", folder, "--ride"], /--ride.*값이 올바르지/],
    [["run", folder, "extra"], /하나만/],
    [["run", folder, "--env-var", "token"], /이름=값/],
    [["run", folder, "--lang", "fr"], /ko/],
    [["run", folder + "/none.json"], /파일이 없어요/],
    [["run", folder + "/spec.json"], /OpenAPI/],
    [["run", folder], /코스가 여러 개예요[\s\S]*One[\s\S]*Two/],
    [["run", folder, "--ride", "Nope"], /찾지 못했어요: Nope[\s\S]*One/],
    [["run", folder, "--ride", "Two"], /이름이 같은[\s\S]*--ride ride-Two[\s\S]*--ride other/],
    [["run", folder, "--ride", "Empty"], /실행할 요청이 없어요/],
    [["run", folder, "--ride", "One", "--env", "Prod"], /환경을 찾지 못했어요: Prod[\s\S]*Local[\s\S]*CI/],
    [["run", folder, "--ride", "Upload"], /--file photo=/],
    [["run", folder, "--ride", "Upload", "--file", `photo=${folder}/none.png`], /파일이 없어요/],
    [["run", folder, "--ride", "Mock"], /시나리오가 삭제/],
    [["run", folder, "--ride", "One", "--vars-file", folder + "/none.env"], /파일이 없어요/],
    [["run", folder, "--ride", "One", "--reporter-json", folder], /보고서를 쓸 수 없어요/],
    [["run", folder, "--ride", "One", "--reporter-json", "-", "--reporter-junit", "-"], /하나만/],
    [["run", folder, "--ride", "One", "--reporter-json", folder + "/same", "--reporter-junit", folder + "/x/../same"], /서로 다른 파일/],
  ]) {
    const { code, stderr } = await call(args[0] === "run" && args.length > 2 && args.at(-1) !== "--ride" ? [...args, ...base] : args);
    assert.equal(code, 2, args.join(" "));
    assert.match(stderr, message, args.join(" "));
  }
  assert.equal(seen.length, 0);
});

test("help and version exit with 0, in the language of the system or the one asked for", async () => {
  assert.match((await call(["--help"])).stdout, /종료 코드/);
  assert.match((await call(["-h"], { env: { LANG: "C.UTF-8" } })).stdout, /Exit codes/);
  assert.match((await call(["-h", "--lang", "en"])).stdout, /Exit codes/);
  assert.deepEqual(await call(["-v"]), { code: 0, stdout: "1.2.3\n", stderr: "" });
});

test("a request that needs a login in the browser fails and says why", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [request("Mine", "GET", "/me", { authConfig: oauth({ grantType: "authorization_code", authUrl: "{{baseUrl}}/authorize" }) })], rides: [course("Smoke", ["Mine"])] });
  const { code, stdout } = await call(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`], { env: secretEnv });
  assert.equal(code, 1);
  assert.match(stdout, /브라우저로 로그인할 수 없으니 Grant Type을 Client Credentials로/);
  assert.equal(seen.length, 0);
});

test("a refused client secret stays hidden, also in what the token server repeats", async (t) => {
  const { url } = await api(t);
  const wrong = "wrong-secret-99";
  const folder = await project(t, { requests: [request("Report", "GET", "/report", { authConfig: oauth() })], rides: [course("Smoke", ["Report"])] });
  const { code, stdout } = await call(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`, "--reporter-json", "-"], { env: { FREE_RIDER_VAR_clientSecret: wrong } });
  assert.equal(code, 1);
  assert.match(stdout, /invalid_client/);
  assert.ok(!stdout.includes(wrong) && !stdout.includes(Buffer.from("ci:" + wrong).toString("base64")), stdout);
});

test("an OAuth token the server repeats is hidden everywhere, and a 401 does not send anybody to the app", async (t) => {
  const { url } = await api(t, { "/no": ({ req, res }) => { res.writeHead(401, "No " + req.headers.authorization.slice(7), { "content-type": "text/plain" }); res.end(req.headers.authorization); } });
  const folder = await project(t, { requests: [request(`No`, "GET", "/no", { authConfig: oauth() })], rides: [course("Smoke", ["No"])] });
  const { code, stdout, stderr } = await call(["run", folder, "--ride", "Smoke", "--env", "CI", "--env-var", `baseUrl=${url}`, "--reporter-json", path.join(folder, "r.json"), "--reporter-junit", path.join(folder, "r.xml")], { env: secretEnv });
  assert.equal(code, 1);
  const everything = stdout + stderr + await fs.readFile(path.join(folder, "r.json"), "utf8") + await fs.readFile(path.join(folder, "r.xml"), "utf8");
  hidesSecrets(everything);
  assert.match(stdout, /서버가 토큰을 받지 않았어요\. .*Scope/);
  assert.ok(!everything.includes("Auth 탭"));
});

test("every value from the environment of the process is hidden, however plain it looks", async (t) => {
  const { url } = await api(t, { "/say": ({ send }) => send(500, "the code is 4821 and the plan is gold") });
  const folder = await project(t, { requests: [request("Say", "GET", "/say?q={{code}}")], rides: [course("Smoke", ["Say"])] });
  await fs.writeFile(path.join(folder, "ci.env"), "plan=gold\ncode=1111\n");
  const { stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--vars-file", path.join(folder, "ci.env")], { env: { FREE_RIDER_VAR_code: "4821" } });
  assert.match(stdout, /the code is \{\{code\}\} and the plan is \{\{plan\}\}/);
  assert.doesNotMatch(stdout, /4821|gold/);
});

test("a value that a later step shows to be secret is hidden in the reports of earlier steps", async (t) => {
  const late = "late-value-424242";
  const { url } = await api(t, { "/first": ({ send }) => send(500, `see ${late}`), "/second": ({ send }) => send(200, { accessToken: late }) });
  const folder = await project(t, { requests: [request("First", "GET", "/first"), request("Second", "GET", "/second", { extract: { token: "accessToken" } })], rides: [course("Smoke", ["First", "Second"], { stopOnFailure: false })] });
  const { stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", "-"]);
  assert.equal(JSON.parse(stdout).steps[0].body, "see {{token}}");
});

test("what a server says cannot control the terminal or GitHub Actions", async (t) => {
  const { url } = await api(t, { "/say": ({ send }) => send(500, "\u001b[2Jx\n::stop-commands::y\n##[add-mask]z\u0000") });
  const folder = await project(t, { requests: [request("Say", "GET", "/say")], rides: [course("Smoke", ["Say"])] });
  const junit = path.join(folder, "r.xml");
  const { stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-junit", junit]);
  assert.doesNotMatch(stdout, /\u001b|^\s*::|##\[/m);
  assert.doesNotMatch(await fs.readFile(junit, "utf8"), /[\u0000\u001b]/);
});

test("with a report on standard output, only the report is there", async (t) => {
  const { url } = await api(t);
  const folder = await project(t, { requests: [login], rides: [course("Smoke", ["Login"])] });
  const { stdout, stderr } = await call(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`, "--reporter-json", "-"], { env: secretEnv });
  assert.equal(JSON.parse(stdout).state, "passed");
  assert.match(stderr, /Ride: Smoke/);
});

test("a Course that uses the Mock server runs through one, and not against the real server", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [request("Pay", "POST", "/pay"), request("Real", "GET", "/ok")], rides: [course("Smoke", ["Pay", "Real"], { mockScenarioId: "down" })],
    mock: { scenarios: [{ id: "down", name: "Down" }], rules: [{ method: "POST", path: "/pay", mode: "mock", status: 503, responseMode: "custom", body: "{}", scenarioId: "down" }] } });
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`]);
  assert.equal(code, 1);
  assert.match(stdout, /1\. Pay {2}POST {2}503/);
  assert.equal(seen.length, 0);
});

test("files for a multipart request are named in the call", async (t) => {
  const { url, seen } = await api(t, { "/upload": ({ send }) => send(200, {}) });
  const part = { id: "p", kind: "file", key: "photo" };
  const upload = (id) => request(id, "POST", "/upload", { bodyType: "multipart", body: JSON.stringify({ __freeRiderMultipart: 1, parts: [part] }) });
  const folder = await project(t, { requests: [upload("First"), upload("Second")], rides: [course("Smoke", ["First", "Second"])] });
  await fs.writeFile(path.join(folder, "a.png"), "AAA");
  await fs.writeFile(path.join(folder, "b.txt"), "BBB");
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--file", `photo=${folder}/a.png`, "--file", `Second/photo=${folder}/b.txt`]);
  assert.equal(code, 0, stdout);
  assert.match(seen[0].body, /filename="a\.png"\r\nContent-Type: image\/png\r\n\r\nAAA/);
  assert.match(seen[1].body, /filename="b\.txt"\r\nContent-Type: text\/plain\r\n\r\nBBB/);
});

test("empty variables are named before the Ride, but not those that a step or a script sets", async (t) => {
  const { url } = await api(t);
  const folder = await project(t, { requests: [login, request("Next", "GET", "/ok?a={{accessToken}}&b={{made}}&c={{missing}}")], rides: [course("Smoke", ["Login", "Next"])],
    interceptors: { enabled: true, before: 'ctx.vars.set("made", "1")', after: "" } });
  const { stdout } = await call(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`]);
  assert.match(stdout, /값이 빈 변수가 있어요: password, missing\./);
});

test("a secret typed into a request's own variable can be given from outside", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [request("Ping", "GET", "/ok", { vars: [{ key: "apiKey", value: "typed-in-the-app", enabled: true }], headers: [{ key: "X-Key", value: "{{apiKey}}", enabled: true }] })], rides: [course("Smoke", ["Ping"])] });
  await call(["run", folder, "--env-var", `baseUrl=${url}`], { env: { FREE_RIDER_VAR_apiKey: "from-outside" } });
  assert.equal(seen[0].headers["x-key"], "from-outside");
});

test("a file from an early version runs its list of requests", async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { version: 1, requests: [{ id: "Old", name: "Old", method: "GET", url: "{{baseUrl}}/ok" }], runPlan: [{ id: "Old", enabled: true }] });
  const { code } = await call(["run", folder, "--env-var", `baseUrl=${url}`]);
  assert.equal(code, 1); // 404
  assert.equal(seen.length, 1);
});

test("stopping ends the Ride with 1 and still writes the report", async (t) => {
  const controller = new AbortController();
  const { url } = await api(t, { "/slow": () => controller.abort() });
  const folder = await project(t, { requests: [request("Slow", "GET", "/slow"), request("Next", "GET", "/ok")], rides: [course("Smoke", ["Slow", "Next"], { stopOnFailure: false })] });
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", "-"], { signal: controller.signal });
  assert.equal(code, 1);
  const report = JSON.parse(stdout);
  assert.deepEqual([report.state, ...report.steps.map(({ state }) => state)], ["stopped", "failed", "notRun"]);
});

test("the number of a request is 1 in every step, as for a single request in the app", async (t) => {
  const { url, seen } = await api(t, { "/ok": ({ send }) => send(200, {}) });
  const folder = await project(t, { requests: [request("One", "GET", "/ok?n={{$index}}&m={{missing}}"), request("Two", "GET", "/ok?n={{$index}}")], rides: [course("Smoke", ["One", "Two", "Two"])] });
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--env-var", "missing="]);
  assert.equal(code, 0, stdout);
  assert.deepEqual(seen.map(({ path: address }) => address), ["/ok?n=1&m=", "/ok?n=1", "/ok?n=1"]);
  assert.match(stdout, /값이 빈 변수가 있어요: missing\./);
});

const files = async (folder) => (await fs.readdir(folder)).sort();

test("a run that sends nothing leaves no report and keeps the old one", async (t) => {
  const { url } = await api(t);
  const folder = await project(t, { requests: [login], rides: [course("Mock", ["Login"], { useMockProxy: true })] });
  const old = path.join(folder, "old.json"), junit = path.join(folder, "new.xml"), before = await files(folder);
  await fs.writeFile(old, "yesterday");
  const args = ["run", folder, "--reporter-json", old, "--reporter-junit", junit];
  assert.equal((await call(args)).code, 2, "the Mock Proxy has no baseUrl to go to");
  assert.equal(await fs.readFile(old, "utf8"), "yesterday");
  assert.deepEqual(await files(folder), [...before, "old.json"].sort());
  await call([...args, "--env-var", `baseUrl=${url}`]);
  assert.equal(JSON.parse(await fs.readFile(old, "utf8")).total, 1, "a shorter report leaves nothing of a longer one");
  assert.match(await fs.readFile(junit, "utf8"), /<\/testsuites>\s*$/);
});

test("both reports in one file are refused, also under two names", { skip: process.platform === "win32" }, async (t) => {
  const { url, seen } = await api(t);
  const folder = await project(t, { requests: [login], rides: [course("Smoke", ["Login"])] });
  await fs.mkdir(path.join(folder, "out"));
  await fs.symlink(path.join(folder, "out"), path.join(folder, "link"));
  const { code } = await call(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", folder + "/out/r", "--reporter-junit", folder + "/link/r"]);
  assert.deepEqual([code, seen.length, await files(path.join(folder, "out"))], [2, 0, []]);
});

test("a report can go to a device", { skip: process.platform === "win32" }, async (t) => {
  const { url } = await api(t, { "/ok": ({ send }) => send(200, {}) });
  const folder = await project(t, { requests: [request("A", "GET", "/ok")], rides: [course("Smoke", ["A"])] });
  assert.equal((await call(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", "/dev/null"])).code, 0);
  assert.equal((await fs.stat("/dev/null")).isCharacterDevice(), true);
});

test("a broken collection file exits with 2 and says so", async (t) => {
  const { url, seen } = await api(t);
  const plain = request("Any", "GET", "/ok");
  const folder = await project(t, { requests: [plain], rides: [course("Smoke", ["Any"])] });
  const filename = path.join(folder, "open-api.collection.json"), whole = JSON.parse(await fs.readFile(filename, "utf8"));
  for (const [broken, message = /파일이 올바르지 않아요: .*\(.+\)/] of [
    [{ rides: [null] }], [{ rides: ["Smoke"] }], [{ folders: [null], requests: [{ ...plain, group: "a" }] }],
    [{ mock: { rules: [], scenarios: 5 }, rides: [course("Smoke", ["Any"], { mockScenarioId: "x" })] }, /Mock Proxy로 실행할 수 없어요/],
  ]) {
    await fs.writeFile(filename, JSON.stringify({ ...whole, ...broken }));
    const { code, stderr } = await call(["run", folder, "--env-var", `baseUrl=${url}`]);
    assert.equal(code, 2, JSON.stringify(broken));
    assert.match(stderr, message, JSON.stringify(broken));
  }
  assert.equal(seen.length, 0);
});

test("a typed Host header fails as in the app, instead of being dropped", async (t) => {
  const { url, seen } = await api(t, { "/ok": ({ send }) => send(200, {}) });
  const folder = await project(t, { requests: [request("Site", "GET", "/ok", { headers: [{ key: "hOst", value: "shop.test", enabled: true }] }), request("Off", "GET", "/ok", { headers: [{ key: "Host", value: "shop.test", enabled: false }] })],
    rides: [course("Smoke", ["Site", "Off"], { stopOnFailure: false })] });
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`]);
  assert.equal(code, 1);
  assert.match(stdout, /✗ 1\. Site[\s\S]*Host 헤더[\s\S]*✓ 2\. Off/);
  assert.equal(seen.length, 1);
});

test("a request that Node cannot send says why", async (t) => {
  const { url } = await api(t);
  const folder = await project(t, { requests: [request("Wait", "POST", "/ok", { headers: [{ key: "Expect", value: "100-continue", enabled: true }] })], rides: [course("Smoke", ["Wait"])] });
  const { code, stdout } = await call(["run", folder, "--env-var", `baseUrl=${url}`]);
  assert.equal(code, 1);
  assert.match(stdout, /요청을 보내지 못했습니다\. \(expect header not supported\)/);
  assert.doesNotMatch(stdout, /fetch failed/);
});

// The real process, because Node reads its own options and signals first.
function command(args, { env, ...options } = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, "../src/cli.cjs"), ...args], { ...options, env: { ...process.env, LANG: "ko_KR.UTF-8", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const result = { child, output: "" };
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { result.output += chunk; });
  result.ended = new Promise((resolve) => child.on("close", (code, by) => resolve({ code, by, output: result.output })));
  return result;
}

test("a file with variables that is not there exits with 2 in a real process too", async (t) => {
  const folder = await project(t, { requests: [login], rides: [course("Smoke", ["Login"])] });
  const { code, output } = await command(["run", folder, "--vars-file", folder + "/none.env"]).ended;
  assert.equal(code, 2, output);
  assert.match(output, /파일이 없어요/);
});

test("a signal while a token is awaited ends the process as soon as the report is written", { skip: process.platform === "win32", timeout: 20000 }, async (t) => {
  let asked;
  const waiting = new Promise((resolve) => { asked = resolve; });
  const { url } = await api(t, { "/token": () => asked() }); // Never answers.
  const folder = await project(t, { requests: [request("Report", "GET", "/report", { authConfig: oauth() })], rides: [course("Smoke", ["Report"])] });
  const json = path.join(folder, "r.json");
  const run = command(["run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`, "--reporter-json", json], { env: secretEnv });
  t.after(() => run.child.kill("SIGKILL"));
  await waiting;
  const at = Date.now();
  run.child.kill("SIGINT");
  const { code, output } = await run.ended;
  assert.equal(code, 1, output);
  assert.ok(Date.now() - at < 5000, `took ${Date.now() - at} ms`);
  assert.equal(JSON.parse(await fs.readFile(json, "utf8")).state, "stopped");
});

test("closing the output early, as head does, stops neither the Ride nor the report", { timeout: 20000 }, async (t) => {
  let run;
  const { url, seen } = await api(t, { "/first": ({ send }) => { run.child.stdout.destroy(); run.child.stderr.destroy(); setTimeout(() => send(200, {}), 100); }, "/ok": ({ send }) => send(200, {}) });
  const folder = await project(t, { requests: [request("First", "GET", "/first"), request("Next", "GET", "/ok")], rides: [course("Smoke", ["First", "Next", "Next"])] });
  const json = path.join(folder, "r.json");
  run = command(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", json]);
  t.after(() => run.child.kill("SIGKILL"));
  assert.equal((await run.ended).code, 0);
  assert.equal(seen.length, 3);
  assert.equal(JSON.parse(await fs.readFile(json, "utf8")).passed, 3);
});

test("after the first signal any other one ends the process at once", { skip: process.platform === "win32", timeout: 10000 }, async (t) => {
  let asked;
  const waiting = new Promise((resolve) => { asked = resolve; });
  const { url } = await api(t, { "/ok": () => asked() });
  const folder = await project(t, { requests: [request("Wait", "GET", "/ok")], rides: [course("Smoke", ["Wait"])] });
  // A disk that never ends writing the report.
  await fs.writeFile(path.join(folder, "slow.cjs"), 'require("node:fs/promises").writeFile = () => { process.stdout.write("writing"); setInterval(() => {}, 1000); return new Promise(() => {}); };');
  const run = command(["run", folder, "--env-var", `baseUrl=${url}`, "--reporter-json", path.join(folder, "r.json")], { env: { NODE_OPTIONS: `--require=${path.join(folder, "slow.cjs")}` } });
  t.after(() => run.child.kill("SIGKILL"));
  await waiting;
  run.child.kill("SIGINT");
  while (!run.output.includes("writing")) await new Promise((resolve) => setTimeout(resolve, 20));
  run.child.kill("SIGTERM");
  assert.equal((await run.ended).by, "SIGTERM");
});

test("the packed command runs from an empty folder", { timeout: 60000 }, async (t) => {
  const { build } = require("../scripts/build-cli.cjs");
  const { url } = await api(t);
  const folder = await project(t, { requests: [login, profile], rides: [course("Smoke", ["Login", "Profile"])], interceptors: { enabled: true, before: 'ctx.log("before")', after: "" } });
  const run = (command, args, options) => new Promise((resolve) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    child.on("close", (code) => resolve({ code, output }));
  });
  const packed = build(folder);
  assert.ok((await fs.stat(packed)).size < 1000000, "only what is used is packed");
  assert.equal((await run("tar", ["xzf", packed, "-C", folder])).code, 0);
  // Below node_modules, where npm puts it and where Node treats files differently.
  await fs.mkdir(path.join(folder, "node_modules"));
  await fs.rename(path.join(folder, "package"), path.join(folder, "node_modules/free-rider"));
  const { code, output } = await run(process.execPath, [path.join(folder, "node_modules/free-rider/src/cli.cjs"), "run", folder, "-e", "CI", "--env-var", `baseUrl=${url}`],
    { cwd: os.tmpdir(), env: { ...process.env, ...secretEnv, LANG: "C" } });
  assert.equal(code, 0, output);
  assert.match(output, /2 of 2 steps passed/);
  assert.match(output, /│ before/);
  assert.doesNotMatch(output, /Warning/);
});
