// What an app leaves on the disk: cookies only encrypted, and no answers of APIs.
// Cookie encryption is a switch inside the packaged app, so only a packaged app
// can show that it works. This logs in with an app that saves readable cookies,
// opens the same folder with the packaged app, and looks into the files.
//
//   node scripts/check-saved-cookies.mjs <packaged app> [older app]
//
// Without an older app it uses the Electron in node_modules with this source:
// that one has no encryption, like every version before it was turned on.
// The app from source keeps its cookies under another name, so they are moved first.
// At the end it opens the folder too, which must not touch the encrypted cookies.
// It uses a folder of its own and, on a Mac, never the real keychain.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const [packaged, older] = process.argv.slice(2);
if (!packaged) throw Error("usage: check-saved-cookies.mjs <packaged app> [older app]");
const root = path.join(import.meta.dirname, "..");
const source = [createRequire(import.meta.url)("electron"), root], readable = older ? [older] : source;
const data = fs.mkdtempSync(path.join(os.tmpdir(), "free-rider-cookies-"));
const file = path.join(data, "Partitions", "free-rider-api", "Cookies");
const flags = [...(process.platform === "darwin" ? ["--use-mock-keychain"] : []), ...(process.env.APP_FLAGS?.split(" ") || [])];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const check = (ok, text) => { console.log(ok ? "ok  " : "FAIL", text); if (!ok) process.exitCode = 1; };

// Every value starts with a mark of its own, so a piece of one is found too.
const marks = [], value = () => { const mark = randomBytes(8).toString("hex"); marks.push(mark); return mark + "x".repeat(40); };
const cookies = (from, to, more = "") => Array.from({ length: to - from }, (_, i) => `c${from + i}=${value()}; Max-Age=8640000; Path=/${more}`);
const answers = {
  "/login": () => [
    ...cookies(0, 60), ...cookies(60, 90, "; HttpOnly; SameSite=Strict"), ...cookies(90, 100, "; Secure; SameSite=None"),
    ...cookies(100, 105, "; Secure; SameSite=None; Partitioned"), `here=${value()}; Max-Age=8640000; Path=/only/here`,
    Buffer.from(`bytes=${value()}\u00e9\u00fc; Max-Age=8640000; Path=/`, "latin1").toString("latin1"),
    `session=${value()}; Path=/`,
  ],
  "/again": () => [...cookies(0, 40), ...cookies(200, 220)], // Leaves the old values in unused parts of the file.
  "/logout": () => Array.from({ length: 10 }, (_, i) => `c${40 + i}=; Max-Age=0; Path=/`),
  "/new": () => [...cookies(0, 5), ...cookies(300, 303)],
};
const sent = {}, times = {}, ANSWER = "an answer of the API ".repeat(20);
const server = http.createServer((req, res) => {
  sent[req.url] = req.headers.cookie || "";
  times[req.url] = (times[req.url] || 0) + 1;
  const list = answers[req.url]?.();
  if (list?.length) res.setHeader("Set-Cookie", list);
  res.setHeader("Cache-Control", "max-age=600");
  res.end(JSON.stringify({ ANSWER }));
});
await new Promise((done) => server.listen(0, "localhost", done));
const address = `http://localhost:${server.address().port}`;

async function start([command, ...args], name) {
  const log = path.join(data, `${name}.log`), out = fs.openSync(log, "w");
  const child = spawn(command, [...args, ...flags, `--user-data-dir=${data}`, "--remote-debugging-port=0"], { stdio: ["ignore", out, out] });
  const end = () => child.exitCode ?? child.signalCode;
  const until = async (what, look, seconds = 45) => {
    for (const limit = Date.now() + seconds * 1000; Date.now() < limit; await sleep(100)) {
      const found = await look();
      if (found) return found;
      if (end() !== null) break;
    }
    child.kill("SIGKILL");
    throw Error(`${name}: ${what}\n${fs.readFileSync(log, "utf8").slice(-3000)}`);
  };
  const port = await until("no debugging port", () => /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(fs.readFileSync(log, "utf8"))?.[1]);
  const page = await until("no window", async () => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((p) => p.type === "page"));
  const socket = new WebSocket(page.webSocketDebuggerUrl), waiting = new Map();
  await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
  socket.onmessage = (event) => { const message = JSON.parse(event.data); waiting.get(message.id)?.(message); };
  let id = 0;
  const run = async (expression) => {
    const { result } = await new Promise((done) => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
    return result.result.value;
  };
  await until("page not ready", () => run("Boolean(window.appReady)").catch(() => false));
  await run("window.appReady.then(() => 1)");
  return {
    log: () => fs.readFileSync(log, "utf8"),
    request: (route) => run(`window.client.send(${JSON.stringify({ id: "r", name: "r", type: "http", method: "GET", url: address + route, query: [], headers: [], vars: [], body: "", bodyType: "json", authConfig: { type: "none" }, extract: {} })}, null, null).then((r) => r.status)`),
    jar: async () => (await run(`window.client["cookie-jar"]()`)).filter((c) => !c.session).map((c) => JSON.stringify(c)).sort(),
    clear: () => run(`window.client["cookie-clear"]()`),
    async stop() {
      socket.close();
      child.kill("SIGTERM");
      for (let i = 0; i < 150 && end() === null; i++) await sleep(100);
      if (end() === null) { child.kill("SIGKILL"); throw Error(`${name} did not quit`); }
    },
  };
}
// What the file says about each cookie, without its value.
function rows() {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const read = db.prepare("SELECT *, length(value) AS plain, length(encrypted_value) AS locked FROM cookies ORDER BY host_key, name, path");
    read.setReadBigInts(true); // The times do not fit in a number.
    const all = read.all();
    return {
      plain: all.filter((row) => row.plain).length,
      locked: all.filter((row) => row.locked).length,
      about: JSON.stringify(all.map(({ value: _v, encrypted_value: _e, plain: _p, locked: _l, last_access_utc: _a, ...rest }) => Object.values(rest).join())),
      count: all.length,
    };
  } finally { db.close(); }
}
// Files that hold any of these texts. A running app deletes some files meanwhile.
const unlessGone = (read, otherwise) => { try { return read(); } catch (error) { if (error.code !== "ENOENT") throw error; return otherwise; } };
const filesIn = (folder) => unlessGone(() => fs.readdirSync(folder, { withFileTypes: true }), [])
  .flatMap((entry) => { const name = path.join(folder, entry.name); return entry.isDirectory() ? filesIn(name) : entry.isFile() ? [name] : []; });
const holding = (texts) => filesIn(data)
  .filter((name) => { const bytes = unlessGone(() => fs.readFileSync(name), Buffer.alloc(0)); return texts.some((text) => bytes.includes(text)); })
  .map((name) => path.relative(data, name));
// Any value ever sent, also in unused parts and in journals.
const leaks = () => holding(marks), answersIn = () => holding([ANSWER]);
const cache = path.join(path.dirname(file), "Cache");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  let app = await start(readable, "older");
  for (const route of ["/login", "/again", "/logout"]) await app.request(route);
  await app.request("/me");
  const jar = await app.jar(), cookieHeader = sent["/me"].split("; ").filter((c) => !c.startsWith("session=")).sort();
  await app.stop();
  if (!older) fs.renameSync(path.join(data, "Partitions", "free-rider-api-dev"), path.dirname(file));
  const before = rows();
  // The source no longer keeps answers, so put one where older versions did.
  if (!older) { fs.mkdirSync(path.join(cache, "Cache_Data"), { recursive: true }); fs.writeFileSync(path.join(cache, "Cache_Data", "0_0"), ANSWER); }
  check(before.plain > 100 && before.locked === 0 && leaks().includes(path.relative(data, file)), `an older app leaves ${before.plain} readable cookies`);
  check(answersIn().length > 0, "and readable answers");

  app = await start([packaged], "updated");
  const updated = rows();
  check(updated.plain === 0 && updated.locked === before.count, `the packaged app encrypted ${updated.locked} of ${before.count} before the window was ready`);
  check(updated.about === before.about, "everything else about them stayed as it was");
  check(leaks().length === 0, `no value is readable in any file ${leaks()}`);
  check(same(await app.jar(), jar), `the app still has all ${jar.length} cookies`);
  for (let i = 0; i < 3; i++) await app.request("/again/me");
  check(same(sent["/again/me"].split("; ").sort(), cookieHeader), "and sends the same ones");
  check(times["/again/me"] === 3, `the server got ${times["/again/me"]} of 3 requests whose answer may be kept`);
  await app.request("/new");
  const next = await app.jar();
  check(next.length === jar.length + 3, "an API can set more");
  await app.stop();
  check(rows().plain === 0 && rows().count === next.length && leaks().length === 0, `new cookies are saved encrypted too ${leaks()}`);
  check(!fs.existsSync(cache) && answersIn().length === 0, `no answer is left in any file ${answersIn()}`);

  app = await start([packaged], "again");
  check(same(await app.jar(), next), `all ${next.length} are there after a restart`);
  check(!/encrypt/i.test(app.log()), "no complaint about encryption");
  await app.stop();

  app = await start(source, "source");
  check((await app.jar()).length === 0, "an app started from source does not use them");
  await app.request("/new");
  await app.stop();
  app = await start([packaged], "after source");
  check(same(await app.jar(), next), `and all ${next.length} are still there afterwards`);
  await app.stop();
  // The session that encrypted the copy can still write its settings while the folder
  // is being deleted. That holds no cookies, and the next start deletes it.
  const work = () => fs.readdirSync(data).filter((name) => name.startsWith("cookies-to-encrypt"));
  const copies = work().flatMap((name) => fs.readdirSync(path.join(data, name)).map((entry) => `${name}/${entry}`));
  check(!copies.some((name) => path.basename(name).startsWith("Cookies")) && !leaks().some((name) => name.startsWith("cookies-to-encrypt")), `the working copy is gone ${copies}`);
  app = await start([packaged], "last");
  check(same(await app.jar(), next), `all ${next.length} are still there`);
  await app.stop();
  check(work().length === 0, `and its folder too ${work()}`);
} finally {
  server.closeAllConnections();
  server.close();
  if (process.env.KEEP) console.log("kept", data);
  else fs.rmSync(data, { recursive: true, force: true });
}
process.exit();
