#!/usr/bin/env node
"use strict";

// The command line: runs a saved Course without the app. No Electron in here.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Free Rider needs Node.js 22.12 or later. This is ${process.versions.node}.`);
  process.exit(2);
}
const { main } = require("./modules/cli/index.cjs");
const { version } = require("../package.json");

const controller = new AbortController();
// The first one ends the Ride and still writes the reports; the next one ends the process.
for (const name of ["SIGINT", "SIGTERM"]) process.once(name, () => controller.abort());
main(process.argv.slice(2), { version, signal: controller.signal }).then(
  (code) => { process.exitCode = code; },
  (error) => { console.error(error.message); process.exitCode = 1; },
);
