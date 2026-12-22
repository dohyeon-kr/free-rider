const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { GitWorkspace } = require("../src/modules/git/index.cjs");

async function repository(t, prefix = "api-git-") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  return { dir, git };
}

async function initialCommit(dir, git) {
  await fs.writeFile(path.join(dir, "README.md"), "base\n");
  git("add", ".");
  git("commit", "-qm", "init");
}

test("Git commits only collection while preserving unrelated staged work", async (t) => {
  const { dir, git } = await repository(t);
  await initialCommit(dir, git);
  await fs.writeFile(path.join(dir, "other.txt"), "unrelated\n");
  git("add", "other.txt");
  const w = new GitWorkspace();
  await w.open(dir);
  await w.save({ version: 1, requests: [] });
  await w.diff();
  await w.commit("API collection");
  assert.equal(
    git("show", "--format=", "--name-only", "HEAD").trim(),
    "open-api.collection.json",
  );
  assert.match(git("status", "--short"), /A  other.txt/);
});

test("Git supports an unborn repository, new-file diff and collection history", async t => {
  const { dir, git } = await repository(t, "fr-git-new-");
  const w = new GitWorkspace();
  assert.deepEqual((await w.open(dir)).commits, []);
  await w.save({ id: "one" });
  assert.match(await w.diff(), /\+.*one/);
  await w.commit("first collection");
  assert.equal((await w.status()).commits[0].message, "first collection");
  assert.equal(await w.diff(), "");
});

test("Git requires a fresh diff review before commit", async t => {
  const { dir, git } = await repository(t, "fr-git-review-");
  await initialCommit(dir, git);
  const w = new GitWorkspace();
  await w.open(dir);
  await w.save({ version: 1, requests: [] });

  await assert.rejects(() => w.commit("unreviewed"), /변경 내용을 다시 확인/);
  await w.diff();

  await fs.writeFile(
    path.join(dir, "open-api.collection.json"),
    JSON.stringify({ version: 2, requests: [] }, null, 2) + "\n",
  );
  await assert.rejects(() => w.commit("changed after review"), /변경 내용을 다시 확인/);

  await w.diff();
  git("switch", "-qc", "review-branch");
  await assert.rejects(() => w.commit("wrong branch"), /변경 내용을 다시 확인/);

  await w.diff();
  await w.commit("reviewed collection");
  assert.equal(git("log", "-1", "--format=%s").trim(), "reviewed collection");
});

test("saving again invalidates an earlier diff review", async t => {
  const { dir, git } = await repository(t, "fr-git-save-review-");
  await initialCommit(dir, git);
  const w = new GitWorkspace();
  await w.open(dir);
  const collection = { version: 1, requests: [] };
  await w.save(collection);
  await w.diff();
  await w.save(collection);
  await assert.rejects(() => w.commit("stale review"), /변경 내용을 다시 확인/);
});

test("Git saves the collection atomically and refuses a symlink target", async t => {
  const { dir } = await repository(t, "fr-git-atomic-");
  const w = new GitWorkspace();
  await w.open(dir);
  const target = path.join(dir, "open-api.collection.json");

  await w.save({ id: "atomic" });
  assert.equal(
    await fs.readFile(target, "utf8"),
    JSON.stringify({ id: "atomic" }, null, 2) + "\n",
  );
  assert.equal(
    (await fs.readdir(dir)).some(name => name.includes("open-api.collection.json") && name.endsWith(".tmp")),
    false,
  );

  const protectedFile = path.join(dir, "protected.json");
  await fs.writeFile(protectedFile, "do not replace\n");
  await fs.rm(target);
  await fs.symlink(protectedFile, target);
  await assert.rejects(() => w.save({ id: "unsafe" }), /심볼릭 링크/);
  assert.equal(await fs.readFile(protectedFile, "utf8"), "do not replace\n");
  assert.equal(
    (await fs.readdir(dir)).some(name => name.includes("open-api.collection.json") && name.endsWith(".tmp")),
    false,
  );
});

test("Git failures explain the cause without the raw command", async t => {
  const plain = await fs.mkdtemp(path.join(os.tmpdir(), "fr-git-plain-"));
  t.after(() => fs.rm(plain, { recursive: true, force: true }));
  await assert.rejects(new GitWorkspace().open(plain), error =>
    /Git 저장소가 아닙니다/.test(error.message) && !/Command failed|rev-parse/.test(error.message));
  await assert.rejects(new GitWorkspace().open(path.join(plain, "gone")), /찾을 수 없습니다/);

  const { dir, git } = await repository(t, "fr-git-identity-");
  git("config", "user.name", "");
  git("config", "user.email", "");
  const w = new GitWorkspace();
  await w.open(dir);
  await w.save({ id: "identity" });
  await w.diff();
  await assert.rejects(w.commit("no identity"), /이름과 이메일이 없습니다/);
});

test("Git shows what a commit hook printed", async t => {
  const { dir } = await repository(t, "fr-git-hook-");
  await fs.mkdir(path.join(dir, ".git/hooks"), { recursive: true });
  await fs.writeFile(path.join(dir, ".git/hooks/pre-commit"), "#!/bin/sh\necho 'lint: fix the title' >&2\nexit 1\n", { mode: 0o755 });
  const w = new GitWorkspace();
  await w.open(dir);
  await w.save({ id: "hook" });
  await w.diff();
  await assert.rejects(w.commit("blocked"), /lint: fix the title/);
});

test("Git shows a diff larger than one megabyte", async t => {
  const { dir } = await repository(t, "fr-git-large-");
  const w = new GitWorkspace();
  await w.open(dir);
  const rows = name => Array.from({ length: 40000 }, (_, i) => ({ id: i, name: name + i }));
  await w.save({ rows: rows("a") });
  await w.diff();
  await w.commit("large");
  await w.save({ rows: rows("b") });
  assert.ok((await w.diff()).length > 1024 * 1024);
});

test("Git answers in English so its failures can be explained", async t => {
  const { dir } = await repository(t);
  const saved = process.env.LANGUAGE;
  process.env.LANGUAGE = "ko";
  t.after(() => { if (saved === undefined) delete process.env.LANGUAGE; else process.env.LANGUAGE = saved; });
  const w = new GitWorkspace();
  await w.open(dir);
  assert.equal((await w.command(["-c", "alias.lang=!printenv LANGUAGE", "lang"])).trim(), "en");
});
