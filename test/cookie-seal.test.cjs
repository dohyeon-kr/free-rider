const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { sealCookies } = require("../src/modules/cookies/seal.cjs");
const { deleteSavedCookies, openCookies } = require("../src/modules/cookies/index.cjs");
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

test("no cookie file is made when there is none", async (t) => {
  const { file, work } = setup(t);
  assert.deepEqual(await sealCookies({ file, work, openSession: chromium }), { sealed: 0, left: 0 });
  assert.equal(fs.existsSync(file), false);
});

test("an older file is left to Chromium", async (t) => {
  const { file, work } = setup(t, [["a", "secret-a"]], 23);
  assert.deepEqual(await sealCookies({ file, work, openSession: () => assert.fail() }), { sealed: 0, left: 1 });
  assert.deepEqual(read(file), [["a", "secret-a", ""]]);
});

// An app with a data folder: encrypted cookies of an API, and the copy of a start that was cut off.
function appFolder(t, { isPackaged = true, ...codec } = {}) {
  const { folder } = setup(t), api = path.join(folder, "Partitions", "free-rider-api", "Cookies"), copy = path.join(folder, "cookies-to-encrypt-1");
  cookieFile(api, [["a", "", "locked:a"], ["b", "secret-b"]]);
  cookieFile(path.join(copy, "Cookies"), [["b", "secret-b"]], 23);
  const reports = [], opened = [];
  return { folder, api, copy, reports, opened, start: () => openCookies({
    app: { isPackaged, getPath: () => folder },
    session: { fromPath: (name) => (opened.push(name), chromium(name)) },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (text) => `key:${text}`, decryptStringAsync: async (text) => ({ result: text.slice(4) }), ...codec },
    wait: 50,
    report: (...args) => reports.push(args.join(" ")),
  }) };
}

test("with the key, saved cookies are encrypted and kept", async (t) => {
  const { api, copy, reports, start } = appFolder(t);
  assert.deepEqual(await start(), { partition: "persist:free-rider-api", kept: true });
  assert.deepEqual(read(api), [["a", "", "locked:a"], ["b", "", "locked:secret-b"]]);
  assert.equal(fs.existsSync(copy), false);
  assert.deepEqual(reports, []);
});

test("an app started from source never opens the cookies of the installed one", async (t) => {
  const { api, opened, start } = appFolder(t, { isPackaged: false, isEncryptionAvailable: () => assert.fail("it needs no key") });
  const before = fs.readFileSync(api);
  assert.deepEqual(await start(), { partition: "persist:free-rider-api-dev", kept: true });
  assert.deepEqual(fs.readFileSync(api), before);
  assert.deepEqual(opened, []);
});

test("without the key for cookies, their file is not opened and only the readable copy goes away", async (t) => {
  const failures = {
    "no key at all": { isEncryptionAvailable: () => false },
    "only the second read fails": { decryptStringAsync: async () => { throw Error("temporarily unavailable"); } },
    "the second read never ends": { decryptStringAsync: () => new Promise(() => {}) },
    "the second read gives another key": { decryptStringAsync: async () => ({ result: "?" }) },
  };
  for (const [what, codec] of Object.entries(failures)) {
    const { api, copy, opened, reports, start } = appFolder(t, codec), before = read(api);
    assert.deepEqual(await start(), { partition: "free-rider-api", kept: false }, what);
    assert.deepEqual(read(api), before, what);
    assert.deepEqual(opened, [], what);
    assert.equal(fs.existsSync(copy), false, what);
    assert.equal(reports.length, 1, what);
  }
});

test("the readable copy stays while the real file is missing or broken", async (t) => {
  for (const codec of [{}, { isEncryptionAvailable: () => false }])
    for (const spoil of [(file) => fs.rmSync(file), (file) => fs.writeFileSync(file, "not a database")]) {
      const { api, copy, start } = appFolder(t, codec);
      spoil(api);
      await start();
      assert.deepEqual(read(path.join(copy, "Cookies")), [["b", "secret-b", ""]]);
    }
});

test("deleting all cookies without the key empties the disk too", async (t) => {
  const { folder, api, copy, start } = appFolder(t, { isEncryptionAvailable: () => false });
  await start();
  fs.mkdirSync(copy, { recursive: true });
  await deleteSavedCookies(folder);
  for (const name of [api, copy]) assert.equal(fs.existsSync(name), false);
  await deleteSavedCookies(folder); // Nothing there is fine.
});

test("one broken cookie file does not hold back the others or the app", async (t) => {
  const { folder, api, reports, start } = appFolder(t);
  fs.writeFileSync(path.join(folder, "Cookies"), "not a database");
  assert.equal((await start()).kept, true);
  assert.deepEqual(read(api), [["a", "", "locked:a"], ["b", "", "locked:secret-b"]]);
  assert.equal(fs.readFileSync(path.join(folder, "Cookies"), "utf8"), "not a database");
  assert.equal(reports.length, 1);
  assert.ok(!reports[0].includes("secret"));
});
