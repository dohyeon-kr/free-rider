"use strict";

const { WorkspaceStore } = require("../workspace/index.cjs");

// OAuth tokens in their own file, encrypted like the workspace. They are not in
// a collection, so no export, Git commit or AI tool can come across them there,
// and an earlier version of the app leaves the file alone.
const MOST = 500;

class TokenStore {
  #tokens = new Map();
  #file; #loading;
  // Without a file (tests, the command line) tokens live as long as the app.
  constructor(filename = "", codec = null) {
    this.#file = filename ? new WorkspaceStore(filename, codec) : null;
    this.kept = true; // false: the last change could not be written.
  }
  load() {
    return this.#loading ||= (async () => {
      const value = await this.#file?.load().catch((error) => console.error("OAuth tokens could not be read", error.message));
      for (const token of Array.isArray(value?.tokens) ? value.tokens : [])
        if (typeof token?.id === "string" && typeof token.accessToken === "string" && !this.#tokens.has(token.id)) this.#tokens.set(token.id, token);
    })();
  }
  get(id) { return this.#tokens.get(id) || null; }
  list() { return [...this.#tokens.values()]; }
  async set(token) {
    this.#tokens.delete(token.id);
    this.#tokens.set(token.id, token);
    for (const id of [...this.#tokens.keys()].slice(0, -MOST)) this.#tokens.delete(id);
    await this.#save();
  }
  async remove(wanted) {
    const gone = this.list().filter(wanted);
    for (const { id } of gone) this.#tokens.delete(id);
    if (gone.length) await this.#save();
    return gone.length;
  }
  // A token that cannot be kept still works until the app is closed.
  async #save() {
    if (!this.#file) return;
    try {
      await this.#file.save({ tokens: this.list() });
      this.kept = true;
    } catch (error) {
      this.kept = false;
      console.error("OAuth tokens could not be saved", error.message);
    }
  }
}
module.exports = { TokenStore };
