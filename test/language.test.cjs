const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LanguagePreference } = require("../src/modules/language.cjs");

function folder(t, ...names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-rider-language-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of names) fs.writeFileSync(path.join(dir, name), "");
  return dir;
}
const stored = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "preferences.json"), "utf8"));

test("a new install follows the system language", (t) => {
  const dir = path.join(folder(t), "open-api-client"); // Not even the folder exists yet.
  const language = new LanguagePreference(dir);
  assert.equal(language.choice, "system");
  assert.equal(language.current(["ko-KR", "en-US"]), "ko");
  assert.equal(language.current(["en-US", "ko-KR"]), "en");
  assert.equal(language.current(["ja-JP"]), "en");
  assert.equal(language.current(["kok-IN"]), "en");
  assert.equal(language.current([]), "en");
});

test("someone who used an earlier version keeps Korean", (t) => {
  for (const name of ["workspace.enc", "Local Storage"]) {
    const dir = folder(t, name);
    assert.equal(new LanguagePreference(dir).choice, "ko");
    assert.deepEqual(stored(dir), { language: "ko" });
  }
});

test("the first answer stays after Electron has filled the folder", (t) => {
  const dir = folder(t);
  assert.equal(new LanguagePreference(dir).choice, "system");
  fs.writeFileSync(path.join(dir, "Preferences"), "");
  assert.equal(new LanguagePreference(dir).choice, "system");
});

test("a chosen language is remembered and leaves other settings alone", (t) => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, "preferences.json"), '{"language":"system","later":1}');
  const language = new LanguagePreference(dir);
  language.save("en");
  assert.equal(language.current(["ko-KR"]), "en");
  assert.equal(new LanguagePreference(dir).choice, "en");
  assert.deepEqual(stored(dir), { language: "en", later: 1 });
  assert.throws(() => language.save("fr"));
  assert.equal(language.choice, "en");
});

test("a damaged settings file falls back to Korean for an existing user", (t) => {
  const dir = folder(t, "Preferences");
  fs.writeFileSync(path.join(dir, "preferences.json"), "{");
  assert.equal(new LanguagePreference(dir).choice, "ko");
});
