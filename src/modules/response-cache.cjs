// Pressing Send always asks the server, so the session of the APIs has no
// cache. Versions before that kept addresses and answers in this folder, readable.
const fs = require("node:fs/promises");
const path = require("node:path");

const NO_CACHE = { cache: false }; // For session.fromPartition().

// session.clearCache() finds nothing to clear in a session without a cache, so
// remove the folder. Every start tries, so one that fails is made up for later.
async function removeResponseCache(userData, report = console.error) {
  try {
    await fs.rm(path.join(userData, "Partitions", "free-rider-api", "Cache"), { recursive: true, force: true, maxRetries: 2 });
  } catch (error) {
    report("removing the saved responses failed", error);
  }
}

module.exports = { NO_CACHE, removeResponseCache };
