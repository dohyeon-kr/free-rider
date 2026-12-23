const fs = require("node:fs");
const path = require("node:path");

const CHOICES = ["system", "ko", "en"];
// Versions before the language setting were Korean only and left these behind.
const EARLIER_FILES = [
  "workspace.enc", "network-history.enc", "Partitions", "Local Storage", "Preferences",
];

// The display language belongs to this computer, so it has its own small file.
// It never goes into the workspace, a collection file or Git.
class LanguagePreference {
  // Create this before the app is ready: Electron fills the folder right after.
  constructor(folder) {
    this.folder = folder;
    this.filename = path.join(folder, "preferences.json");
    this.choice = this.#read().language;
    if (CHOICES.includes(this.choice)) return;
    // Someone who already used the app keeps Korean. Only a new install follows the system.
    this.choice = EARLIER_FILES.some((name) => fs.existsSync(path.join(folder, name)))
      ? "ko" : "system";
    try {
      this.save(this.choice);
    } catch (error) {
      console.error("language setting was not saved", error);
    }
  }
  #read() {
    try {
      return JSON.parse(fs.readFileSync(this.filename, "utf8")) || {};
    } catch {
      return {};
    }
  }
  save(choice) {
    if (!CHOICES.includes(choice)) throw Error("Unknown language");
    fs.mkdirSync(this.folder, { recursive: true });
    fs.writeFileSync(this.filename + ".tmp", JSON.stringify({ ...this.#read(), language: choice }));
    fs.renameSync(this.filename + ".tmp", this.filename);
    this.choice = choice;
  }
  current(systemLanguages) {
    if (this.choice !== "system") return this.choice;
    return /^ko\b/i.test(systemLanguages?.[0] || "") ? "ko" : "en";
  }
}

module.exports = { LanguagePreference };
