// Where the cookies of the APIs are kept. Chromium deletes the saved cookies of a
// site when it cannot decrypt one of them, so an app that cannot decrypt them must
// never open their file.
const fs = require("node:fs/promises");
const path = require("node:path");
const { removeCopy, sealCookies, within } = require("./seal.cjs");

const NAME = "free-rider-api";
const WAIT_MS = 10_000;
// The page itself has cookies too: github.com sets some with the announcements.
const files = (userData) => ["", path.join("Partitions", NAME)].map((folder, index) => ({
  file: path.join(userData, folder, "Cookies"),
  work: path.join(userData, `cookies-to-encrypt-${index}`),
}));

// Cookies use the key through the async functions, which read it on their own and
// keep what they got until the app quits. So both ways must work, with one key.
// isAsyncEncryptionAvailable() says yes without a key too.
async function hasKey(safeStorage, wait) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    const { result } = await within(wait, safeStorage.decryptStringAsync(safeStorage.encryptString(NAME)));
    return result === NAME;
  } catch {
    return false;
  }
}

// Returns the session partition to use, and whether its cookies outlive the app
// as they should.
async function openCookies({ app, session, safeStorage, wait = WAIT_MS, report = console.error }) {
  // Only a packaged app encrypts cookies. One started from source uses the same
  // folder, so it keeps its own cookies under another name.
  if (!app.isPackaged) return { partition: `persist:${NAME}-dev`, kept: true };
  const key = await hasKey(safeStorage, wait);
  if (!key) report("no encryption key: cookies are not saved this time");
  // One file that fails must not hold back the other or the app.
  for (const place of files(app.getPath("userData")))
    try {
      if (!key) await removeCopy(place);
      else {
        const { left } = await sealCookies({ ...place, openSession: (folder) => session.fromPath(folder, { cache: false }) });
        if (left) report(`${left} saved cookies are not encrypted yet`);
      }
    } catch (error) {
      report("encrypting saved cookies failed", error);
    }
  return key ? { partition: `persist:${NAME}`, kept: true } : { partition: NAME, kept: false };
}

// For a start without the key, when no session has the file open.
async function deleteSavedCookies(userData) {
  const { file, work } = files(userData)[1];
  for (const name of [file, `${file}-journal`, work]) await fs.rm(name, { recursive: true, force: true });
}

module.exports = { deleteSavedCookies, openCookies };
