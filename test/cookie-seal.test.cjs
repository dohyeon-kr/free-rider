const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { sealCookies, sealSavedCookies } = require("../src/modules/cookies/seal.cjs");
const { build } = require("../package.json");

const KEYS = "host_key, top_frame_site_key, has_cross_site_ancestor, name, path, source_scheme, source_port";
function cookieFile(file, cookies, version = 24) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO meta VALUES ('version', '${version}'), ('last_compatible_version', '${version}');
    CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, has_cross_site_ancestor INTEGER, name TEXT, path TEXT, source_scheme INTEGER, source_port INTEGER,
      last_update_utc INTEGER, value TEXT, encrypted_value BLOB, UNIQUE (${KEYS}))`);
  for (const [name, value, encrypted = ""] of cookies)
    db.prepare("INSERT INTO cookies VALUES ('a.test', '', 0, ?, '/', 2, 443, 7, ?, ?)").run(name, value, Buffer.from(encrypted));
  db.close();
}
const read = (file) => {
  const db = new DatabaseSync(file);
  try {
    return db.prepare("SELECT name, value, CAST(encrypted_value AS TEXT) AS locked FROM cookies ORDER BY name").all().map((row) => Object.values(row));
  } finally { db.close(); }
};
// What Chromium does with a version 23 file when it reads the cookies.
const chromium = (folder) => ({ cookies: { async get() {
  const db = new DatabaseSync(path.join(folder, "Cookies"));
  if (db.prepare("SELECT value FROM meta WHERE key = 'version'").get().value === "23")
    db.exec("UPDATE cookies SET encrypted_value = CAST('locked:' || value AS BLOB), value = ''; UPDATE meta SET value = '24'");
  db.close();
} } });
function setup(t, cookies, version) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cookie-seal-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "Cookies"), work = path.join(folder, "work");
  if (cookies) cookieFile(file, cookies, version);
  return { folder, file, work };
}

test("the packaged app encrypts cookies, and no other switch of Electron changes", () => {
  assert.deepEqual(build.electronFuses, { enableCookieEncryption: true });
});

test("readable cookies are encrypted once and encrypted ones are left alone", async (t) => {
  const { file, work } = setup(t, [["a", "secret-a"], ["b", "secret-b"], ["c", "", "locked:c"], ["empty", ""]]);
  let opened = 0;
  const openSession = (folder) => (opened++, chromium(folder));
  assert.deepEqual(await sealCookies({ file, work, openSession }), { sealed: 2, left: 0 });
  const wanted = [["a", "", "locked:secret-a"], ["b", "", "locked:secret-b"], ["c", "", "locked:c"], ["empty", "", ""]];
  assert.deepEqual(read(file), wanted);
  assert.equal(fs.existsSync(work), false);
  assert.deepEqual(await sealCookies({ file, work, openSession }), { sealed: 0, left: 0 });
  assert.equal(opened, 1, "nothing left to do on the next start");
  assert.deepEqual(read(file), wanted);
});

test("pieces of deleted cookies in unused parts of the file go away", async (t) => {
  const { file, work } = setup(t, [["a", "", "locked:a"]]);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA secure_delete = OFF");
  db.prepare("INSERT INTO cookies VALUES ('a.test', '', 0, 'old', '/', 2, 443, 7, ?, '')").run("deleted-secret".repeat(400));
  db.exec("DELETE FROM cookies WHERE name = 'old'");
  db.close();
  assert.ok(fs.readFileSync(file).includes("deleted-secret"));
  await sealCookies({ file, work, openSession: () => assert.fail("no readable cookies") });
  assert.ok(!fs.readFileSync(file).includes("deleted-secret"));
  assert.deepEqual(read(file), [["a", "", "locked:a"]]);
});

test("whatever goes wrong, the cookies stay and the next start tries again", async (t) => {
  const cookies = [["a", "secret-a"], ["b", "secret-b"]], kept = [["a", "secret-a", ""], ["b", "secret-b", ""]];
  const failures = {
    "the session cannot open": () => { throw Error("no session"); },
    "reading fails": () => ({ cookies: { get: async () => { throw Error("no cookies"); } } }),
    "reading never ends": () => ({ cookies: { get: () => new Promise(() => {}) } }),
    "encryption is off": () => ({ cookies: { get: async () => [] } }),
    "Chromium threw the copy away": (folder) => ({ cookies: { get: async () => { fs.rmSync(path.join(folder, "Cookies")); cookieFile(path.join(folder, "Cookies"), []); } } }),
  };
  for (const [what, openSession] of Object.entries(failures)) {
    const { file, work } = setup(t, cookies);
    await sealCookies({ file, work, openSession, wait: 50 }).then((result) => assert.deepEqual(result, { sealed: 0, left: 2 }, what), () => {});
    assert.deepEqual(read(file), kept, what);
    assert.equal(fs.existsSync(work), false, what);
    assert.deepEqual(await sealCookies({ file, work, openSession: chromium }), { sealed: 2, left: 0 }, what);
  }
});

test("a cookie that changed meanwhile keeps its new value", async (t) => {
  const { file, work } = setup(t, [["a", "old"], ["b", "secret-b"]]);
  const result = await sealCookies({ file, work, openSession: (folder) => ({ cookies: { async get() {
    const db = new DatabaseSync(file);
    db.exec("UPDATE cookies SET value = 'new', last_update_utc = 8 WHERE name = 'a'");
    db.close();
    return chromium(folder).cookies.get();
  } } }) });
  assert.deepEqual(result, { sealed: 1, left: 1 });
  assert.deepEqual(read(file), [["a", "new", ""], ["b", "", "locked:secret-b"]]);
});

test("a copy left by a start that was cut off is removed", async (t) => {
  const { file, work } = setup(t);
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Cookies"), "secret");
  assert.deepEqual(await sealCookies({ file, work, openSession: chromium }), { sealed: 0, left: 0 });
  assert.equal(fs.existsSync(work), false);
  assert.equal(fs.existsSync(file), false, "and no cookie file is made");
});

test("an older file is left to Chromium", async (t) => {
  const { file, work } = setup(t, [["a", "secret-a"]], 23);
  assert.deepEqual(await sealCookies({ file, work, openSession: () => assert.fail() }), { sealed: 0, left: 1 });
  assert.deepEqual(read(file), [["a", "secret-a", ""]]);
});

test("one broken cookie file does not hold back the others or the app", async (t) => {
  const { folder, file } = setup(t);
  const api = path.join(folder, "Partitions", "api", "Cookies"), reports = [];
  fs.writeFileSync(file, "not a database");
  cookieFile(api, [["a", "secret-a"]]);
  await sealSavedCookies({ userData: folder, partitions: ["api"], openSession: chromium, report: (...args) => reports.push(args.join(" ")) });
  assert.deepEqual(read(api), [["a", "", "locked:secret-a"]]);
  assert.equal(fs.readFileSync(file, "utf8"), "not a database");
  assert.equal(reports.length, 1);
  assert.ok(!reports[0].includes("secret"));
});
