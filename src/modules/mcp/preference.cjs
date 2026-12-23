"use strict";

const { createHash } = require("node:crypto");
const { PreferencesFile } = require("../preferences-file.cjs");

// The one place that decides whether MCP is on for someone who never chose.
const DEFAULT_ENABLED = true;
const MAX_ADDRESSES = 2000, MAX_TOUCHED = 2000;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);

// On or off belongs to this computer, next to the language in preferences.json.
// It never goes into the workspace, a collection file or Git. Versions before
// this one ignore the "mcp" part and keep it when they save a language.
//
// It also remembers where each collection may send, and which collections AI
// tools changed. The file is not encrypted, so those are hashes, not names.
class McpPreference {
  constructor(folder, { defaultEnabled = DEFAULT_ENABLED } = {}) {
    this.file = new PreferencesFile(folder);
    this.defaultEnabled = defaultEnabled;
  }
  #read() {
    const { mcp } = this.file.read();
    if (mcp === undefined) return {};
    return mcp && typeof mcp === "object" && !Array.isArray(mcp) ? mcp : { enabled: false, unreadable: true };
  }
  #save(change) {
    this.file.update((value) => { value.mcp = { ...this.#read(), ...change }; });
  }
  // Only a real choice is stored. No earlier version stored one, so everybody
  // who updates counts as "never chose". Anything else than a clear yes or no
  // means the choice was lost, and then it stays off.
  get enabled() {
    const { enabled } = this.#read();
    return enabled === undefined ? this.defaultEnabled : enabled === true;
  }
  set enabled(value) {
    this.#save({ enabled: value === true, noticed: true, unreadable: undefined });
  }
  // The choice could not be read, so MCP was left off.
  get unreadable() {
    return this.#read().unreadable === true;
  }
  // The note that says MCP is on, shown once.
  get noticed() {
    return this.#read().noticed === true;
  }
  notice() {
    this.#save({ noticed: true });
  }

  #list(name) {
    const value = this.#read()[name];
    return Array.isArray(value) ? value : [];
  }
  allowed(collectionId, origin) {
    return this.#list("addresses").includes(hash([collectionId, origin]));
  }
  allow(collectionId, origin) {
    const key = hash([collectionId, origin]);
    this.#save({ addresses: [...this.#list("addresses").filter((item) => item !== key), key].slice(-MAX_ADDRESSES) });
  }
  // A collection an AI tool changed. `everything` is set when the list is full,
  // because forgetting one would drop the check for it.
  touched(collectionId) {
    return this.#read().everythingTouched === true || this.#list("touched").includes(hash(collectionId));
  }
  // `origins`: where its requests went before that. Those are the person's own.
  touch(collectionId, origins = []) {
    if (this.touched(collectionId)) return;
    const touched = [...this.#list("touched"), hash(collectionId)];
    const addresses = [...new Set([...this.#list("addresses"), ...origins.map((origin) => hash([collectionId, "own", origin]))])];
    this.#save({ touched: touched.slice(-MAX_TOUCHED), addresses: addresses.slice(-MAX_ADDRESSES),
      ...(touched.length > MAX_TOUCHED ? { everythingTouched: true } : {}) });
  }
  // An address the person set up in the app without having used it yet.
  own(collectionId, origin) {
    return this.#list("addresses").includes(hash([collectionId, "own", origin]));
  }
}

module.exports = { DEFAULT_ENABLED, McpPreference };
