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
// The first one ends the Ride and still writes the reports; any after it ends the process at once.
const SIGNALS = ["SIGINT", "SIGTERM"];
const stop = () => {
  for (const name of SIGNALS) process.off(name, stop);
  controller.abort();
};
for (const name of SIGNALS) process.on(name, stop);

// Whoever reads the output may close it early, as `head` does. Only the text ends then.
for (const stream of [process.stdout, process.stderr])
  stream.on("error", (error) => { if (error.code !== "EPIPE") throw error; });

const written = (stream) => new Promise((resolve) => stream.write("", () => resolve()));
// Something that is still awaited, such as a token, must not keep the process.
async function end(code) {
  process.exitCode = code;
  await Promise.all([written(process.stdout), written(process.stderr)]);
  process.exit();
}
main(process.argv.slice(2), { version, signal: controller.signal }).then(end, (error) => {
  console.error(error.message);
  return end(1);
});
