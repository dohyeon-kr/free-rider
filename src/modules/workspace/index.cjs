const fs = require("node:fs/promises");
const { tr } = require("../../i18n.mjs");
class WorkspaceStore {
  constructor(filename, codec) {
    this.filename = filename;
    this.codec = codec;
    this.queue = Promise.resolve();
    this.unreadable = false;
  }
  // `peek` reads the file for MCP. The screen may still show an empty workspace
  // after a failed load, so only a load for the screen clears `unreadable`.
  async load({ peek = false } = {}) {
    try {
      const bytes=await fs.readFile(this.filename);
      const value=JSON.parse(this.codec.decryptString(bytes));
      if(!value.formatVersion) {
        try {await fs.writeFile(this.filename+".v1.bak",bytes,{flag:"wx",mode:0o600});}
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
  save(value) {
    value = structuredClone(value);
    return this.#enqueue(() => this.#write(value));
  }
  // Update a few fields of the stored file without saving other unsaved edits.
  // Returns false when there is no stored workspace yet.
  patch(change) {
    return this.#enqueue(async () => {
      if (this.unreadable) return false;
      const value = await this.load();
      if (!value) return false;
      change(value);
      await this.#write(value);
      return true;
    });
  }
  #enqueue(run) {
    const task = this.queue.then(run);
    this.queue = task.catch(() => {});
    return task;
  }
  async #write(value) {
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
    await fs.writeFile(this.filename + ".tmp", bytes, { mode: 0o600 });
    await fs.rename(this.filename + ".tmp", this.filename);
  }
}
module.exports = { WorkspaceStore };
