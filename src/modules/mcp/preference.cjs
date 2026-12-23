"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// The one place that decides whether MCP is on for someone who never chose.
const DEFAULT_ENABLED = true;
const MAX_ADDRESSES = 500;

// On or off belongs to this computer, next to the language in preferences.json.
// It never goes into the workspace, a collection file or Git. Versions before
// this one ignore the "mcp" part and keep it when they save a language.
class McpPreference {
  constructor(folder, { defaultEnabled = DEFAULT_ENABLED } = {}) {
    this.filename = path.join(folder, "preferences.json");
    this.defaultEnabled = defaultEnabled;
  }
  #file() {
    try {
      const value = JSON.parse(fs.readFileSync(this.filename, "utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  }
  #read() {
    const value = this.#file().mcp;
    return value && typeof value === "object" ? value : {};
  }
  #save(change) {
    const file = this.#file();
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    fs.writeFileSync(this.filename + ".tmp", JSON.stringify({ ...file, mcp: { ...this.#read(), ...change } }));
    fs.renameSync(this.filename + ".tmp", this.filename);
  }
  // Only a real choice is stored. No earlier version stored one, so everybody
  // who updates counts as "never chose".
  get enabled() {
    const { enabled } = this.#read();
    return typeof enabled === "boolean" ? enabled : this.defaultEnabled;
  }
  set enabled(value) {
    this.#save({ enabled: value === true, noticed: true });
  }
  // The note that says MCP is on, shown once.
  get noticed() {
    return this.#read().noticed === true;
  }
  notice() {
    this.#save({ noticed: true });
  }
  // Where the user allowed secrets to go. The file is not encrypted, so it
  // holds hashes instead of server names.
  #key(collectionId, origin) {
    return createHash("sha256").update(JSON.stringify([collectionId, origin])).digest("hex").slice(0, 32);
  }
  allowed(collectionId, origin) {
    const { addresses } = this.#read();
    return Array.isArray(addresses) && addresses.includes(this.#key(collectionId, origin));
  }
  allow(collectionId, origin) {
    const addresses = this.#read().addresses;
    const key = this.#key(collectionId, origin);
    this.#save({ addresses: [...(Array.isArray(addresses) ? addresses : []).filter((item) => item !== key), key].slice(-MAX_ADDRESSES) });
  }
}

module.exports = { DEFAULT_ENABLED, McpPreference };
