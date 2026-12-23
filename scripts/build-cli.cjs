"use strict";

// Packs the command line into dist/free-rider-cli.tgz, which npx runs from its
// address on the release page. It holds the files that src/cli.cjs needs and the
// one library they use, so running it downloads nothing else.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, ".."), dist = path.join(root, "dist");
const { version, license, repository } = require("../package.json");
const LIBRARY = "quickjs-emscripten";

const ENTRIES = ["src/cli.cjs", "src/modules/scripts/worker.cjs"]; // The worker is started by its path.
const LOCAL = /(?:\brequire\(|\bimport\(|\bfrom\s|\bimport\s)\s*["'](\.{1,2}\/[^"']+)["']/g;

function filesNeeded() {
  const found = new Set();
  const visit = (file) => {
    if (found.has(file)) return;
    found.add(file);
    for (const [, target] of fs.readFileSync(path.join(root, file), "utf8").matchAll(LOCAL)) {
      const next = path.join(path.dirname(file), target);
      if (next !== "package.json") visit(next);
    }
  };
  ENTRIES.forEach(visit);
  return [...found].sort();
}

// Left out of the library: what only browsers, debuggers and editors read, and
// the engines that are never started. Their package.json and index.js stay,
// because the library names them.
const UNUSED = /\.(?:map|d\.m?ts)$|\.global\.js$|\.(?:browser|cloudflare)\.\w+$|wasmfile-(?:debug-\w+|release-asyncify)\/dist\/(?!index\.js$)/;

function build(folder = dist) {
  const stage = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "free-rider-cli-"));
  const copy = (from, to = from) => fs.cpSync(path.join(root, from), path.join(stage, to), { recursive: true, filter: (file) => !UNUSED.test(file) });
  try {
    for (const file of [...filesNeeded(), "LICENSE"]) copy(file);
    const libraries = [LIBRARY];
    for (const name of libraries) { // The list grows while its own dependencies are found.
      copy(`node_modules/${name}`);
      const { dependencies = {} } = require(`${root}/node_modules/${name}/package.json`);
      libraries.push(...Object.keys(dependencies).filter((item) => !libraries.includes(item)));
    }
    fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify({
      name: "free-rider", version, license, repository,
      description: "Runs Free Rider Courses from the terminal and CI",
      bin: { "free-rider": "src/cli.cjs" },
      engines: { node: ">=22.12" },
      dependencies: { [LIBRARY]: require(`${root}/node_modules/${LIBRARY}/package.json`).version },
      bundleDependencies: [LIBRARY],
    }, null, 2) + "\n");
    fs.writeFileSync(path.join(stage, "README.md"), "# Free Rider\n\nRuns saved Courses from the terminal and CI.\nHow to use it: https://dohyeon-kr.github.io/free-rider/en/guide/cli\n");
    fs.mkdirSync(folder, { recursive: true });
    const packed = execFileSync("npm", ["pack", "--ignore-scripts", "--loglevel=error", "--pack-destination", path.resolve(folder)], { cwd: stage, encoding: "utf8" }).trim().split("\n").at(-1);
    const target = path.join(folder, "free-rider-cli.tgz"); // Without the version, so that the address stays the same.
    fs.renameSync(path.join(folder, packed), target);
    return target;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

module.exports = { build, filesNeeded };
if (require.main === module) console.log(build(process.argv[2]));
