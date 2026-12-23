"use strict";

const fs = require("node:fs");
const path = require("node:path");

// preferences.json holds what belongs to this computer: the language, and
// whether AI tools may use the app. A file that is there but cannot be read may
// have said "off", so it never counts as a new one: MCP stays off, and the file
// is copied before anything is written over it.
const missing = (error) => ["ENOENT", "ENOTDIR"].includes(error?.code);

class PreferencesFile {
  constructor(folder) {
    this.folder = folder;
    this.filename = path.join(folder, "preferences.json");
  }
  #parse() {
    let text;
    try {
      text = fs.readFileSync(this.filename, "utf8");
      const value = JSON.parse(text);
      if (value && typeof value === "object" && !Array.isArray(value)) return { value, broken: false };
    } catch (error) {
      if (text === undefined && missing(error)) return { value: {}, broken: false };
    }
    return { value: { mcp: { enabled: false, unreadable: true } }, broken: true };
  }
  read() {
    return this.#parse().value;
  }
  // change(value) edits the settings as they are in the file now.
  update(change) {
    const { value, broken } = this.#parse();
    if (broken)
      try {
        fs.copyFileSync(this.filename, this.filename + ".unreadable");
      } catch (error) {
        console.error("broken settings were not copied", error);
      }
    change(value);
    fs.mkdirSync(this.folder, { recursive: true });
    fs.writeFileSync(this.filename + ".tmp", JSON.stringify(value));
    fs.renameSync(this.filename + ".tmp", this.filename);
  }
}

module.exports = { PreferencesFile };
