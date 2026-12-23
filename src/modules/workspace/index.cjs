const fs = require("node:fs/promises");
const { tr } = require("../../i18n.mjs");
class WorkspaceStore {
  // `backup` keeps the file as it was before the last save, as <filename>.bak.
  constructor(filename, codec, { backup = false } = {}) {
    this.filename = filename;
    this.codec = codec;
    this.queue = Promise.resolve();
    this.unreadable = false;
    this.backup = backup;
  }
  // What is on the screen does not come from the file: copy it before the next save.
  keepOriginal() {
    this.unreadable = true;
  }
  // `peek` reads the file for MCP. The screen may still show an empty workspace
  // after a failed load, so only a load for the screen clears `unreadable`.
  async load({ peek = false } = {}) {
    try {
      const value=JSON.parse(await this.#text());
      if(!value.formatVersion) {
        try {await fs.writeFile(this.filename+".v1.bak",await fs.readFile(this.filename),{flag:"wx",mode:0o600});}
        catch(error) {if(error.code!=="EEXIST")throw error;}
        value.formatVersion=2;
      }
      if (!peek) this.unreadable = false;
      return value;
    } catch (e) {
      const missing = e.code === "ENOENT";
      if (!missing || !peek) this.unreadable = !missing;
      if (missing) return null;
      throw Error(tr`저장된 워크스페이스를 읽지 못했습니다: ${e.message}`);
    }
  }
  // `wanted` is asked right before writing, after everything that waited in line.
  // Returns false when it says no.
  save(value, wanted = () => true) {
    value = structuredClone(value);
    return this.#enqueue(async () => {
      if (!wanted()) return false;
      await this.#write(value, this.backup);
      return true;
    });
  }
  // Update a few fields of the stored file without saving other unsaved edits.
  // Returns false when there is no stored workspace yet, unless it may `create` one.
  // `backup`: this is a save like the ones of the page, so it keeps the file before it.
  patch(change, { create = false, backup = false } = {}) {
    return this.#enqueue(async () => {
      if (this.unreadable) return false;
      const value = await this.load() || (create ? { collections: [] } : null);
      if (!value) return false;
      change(value);
      await this.#write(value, backup && this.backup);
      return true;
    });
  }
  // MCP reads the workspace several times per call. Decrypting it again is only
  // needed when the file is another one than last time.
  async #text() {
    const { mtimeMs, size, ino } = await fs.stat(this.filename), stamp = [mtimeMs, size, ino].join();
    if (this.known?.stamp !== stamp) {
      const text = this.codec.decryptString(await fs.readFile(this.filename));
      this.known = { stamp, text };
    }
    return this.known.text;
  }
  #enqueue(run) {
    const task = this.queue.then(run);
    this.queue = task.catch(() => {});
    return task;
  }
  async #write(value, backup = false) {
    value.formatVersion=2;
    if (!this.codec.isEncryptionAvailable())
      throw Error(tr("운영체제의 암호화 저장소를 사용할 수 없습니다."));
    const bytes = this.codec.encryptString(JSON.stringify(value));
    if (this.unreadable) {
      // The file could not be read, so it may still hold the user's only copy.
      await fs.copyFile(this.filename, this.filename + ".unreadable-" + Date.now()).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      this.unreadable = false;
    }
    if (backup) await this.#backup().catch((error) => console.error("workspace backup failed", error));
    await fs.writeFile(this.filename + ".tmp", bytes, { mode: 0o600 });
    await fs.rename(this.filename + ".tmp", this.filename);
  }
  // Still encrypted. A change to a few fields (patch) leaves the backup alone.
  async #backup() {
    try {
      await fs.copyFile(this.filename, this.filename + ".bak.tmp");
    } catch (error) {
      if (error.code === "ENOENT") return; // The first save.
      throw error;
    }
    await fs.rename(this.filename + ".bak.tmp", this.filename + ".bak");
  }
}
module.exports = { WorkspaceStore };
