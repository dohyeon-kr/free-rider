// Release builds turn on Electron's cookie encryption (package.json,
// electronFuses). Chromium then encrypts a cookie when it is set, but leaves the
// ones already in the file readable until an API sets them again. This encrypts
// those once, before the session opens the file.
//
// Chromium encrypts readable cookies itself when it upgrades a version 23 file.
// So it gets a copy that says it is version 23, and only the encrypted values go
// back into the real file, in one transaction. Whatever fails on the way, the
// real file keeps its cookies and the next start tries again.
const fs = require("node:fs/promises");
const path = require("node:path");

const WAIT_MS = 10_000;
// The cookie file of the Chromium in Electron 44. If a later one no longer upgrades
// version 23, readable cookies stay as they are and scripts/check-saved-cookies.mjs fails.
const VERSION = 24;
const CLEANED = 1; // In user_version, which Chromium leaves alone.
const READABLE = "value <> '' AND length(encrypted_value) = 0";
// The unique key of the table, and the time of the last change.
const SAME = ["host_key", "top_frame_site_key", "has_cross_site_ancestor", "name", "path", "source_scheme", "source_port", "last_update_utc"]
  .map((column) => `copy.${column} = main.cookies.${column}`).join(" AND ");
const ENCRYPTED_COPY = `FROM copy.cookies AS copy WHERE ${SAME} AND copy.value = '' AND length(copy.encrypted_value) > 0`;

const exists = (file) => fs.access(file).then(() => true, () => false);
const count = (db) => db.prepare(`SELECT count(*) AS n FROM main.cookies WHERE ${READABLE}`).get().n;

async function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Encrypting saved cookies took too long.")), ms); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

// file: the cookie file. work: a folder of its own for the copy.
// openSession(folder): an Electron session that keeps its data in that folder.
// Returns how many cookies were encrypted and how many are still readable.
async function sealCookies({ file, work, openSession, wait = WAIT_MS }) {
  await fs.rm(work, { recursive: true, force: true }); // From a start that was cut off.
  if (!(await exists(file))) return { sealed: 0, left: 0 };
  const { DatabaseSync } = require("node:sqlite");
  const open = (name) => {
    const db = new DatabaseSync(name, { timeout: 2000 });
    db.exec("PRAGMA secure_delete = ON");
    return db;
  };
  const db = open(file);
  try {
    const version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value);
    // Chromium upgrades an older file when it opens it, and encrypts it then.
    if (version < VERSION) return { sealed: 0, left: count(db) };
    const before = count(db);
    if (before && version === VERSION) {
      await fs.mkdir(work, { recursive: true, mode: 0o700 });
      const copy = path.join(work, "Cookies");
      db.prepare("VACUUM INTO ?").run(copy);
      await fs.chmod(copy, 0o600);
      const old = open(copy);
      try {
        old.exec(`DELETE FROM cookies WHERE NOT (${READABLE}); UPDATE meta SET value = '${VERSION - 1}' WHERE key IN ('version', 'last_compatible_version')`);
      } finally { old.close(); }
      await within(wait, openSession(work).cookies.get({})); // Reading makes it upgrade the file.
      db.prepare("ATTACH ? AS copy").run(copy);
      try {
        db.exec(`BEGIN IMMEDIATE;
          UPDATE main.cookies SET value = '', encrypted_value = (SELECT copy.encrypted_value ${ENCRYPTED_COPY})
          WHERE ${READABLE} AND EXISTS (SELECT 1 ${ENCRYPTED_COPY});
          PRAGMA user_version = 0;
          COMMIT`);
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      } finally { db.exec("DETACH copy"); }
    }
    const left = count(db);
    // Pieces of older values can stay in unused parts of the file. Writing the
    // file again drops them. Once is enough: from here on only encrypted values go in.
    if (!left && db.prepare("PRAGMA user_version").get().user_version !== CLEANED)
      db.exec(`VACUUM; PRAGMA user_version = ${CLEANED}`);
    return { sealed: before - left, left };
  } finally {
    db.close();
    await fs.rm(work, { recursive: true, force: true });
  }
}

// Every cookie file of the app. One that fails must not hold back the app.
async function sealSavedCookies({ userData, partitions, openSession, report = console.error }) {
  const folders = ["", ...partitions.map((name) => path.join("Partitions", name))];
  for (const [index, folder] of folders.entries())
    try {
      const { left } = await sealCookies({
        file: path.join(userData, folder, "Cookies"),
        work: path.join(userData, `cookies-to-encrypt-${index}`),
        openSession,
      });
      if (left) report(`${left} saved cookies are not encrypted yet`);
    } catch (error) {
      report("encrypting saved cookies failed", error);
    }
}

module.exports = { sealCookies, sealSavedCookies };
