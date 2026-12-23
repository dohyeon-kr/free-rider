"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { setLanguage, tr } = require("../../i18n.mjs");
const { UsageError, helpText, languageOf, parseOptions, variablesFrom } = require("./options.cjs");
const { attachments, chooseEnvironment, chooseRide, emptyVariables, fillVariables, notesOf, readCollection } = require("./setup.cjs");
const { jsonReport, junitReport, textReport } = require("./report.cjs");
const { runRide } = require("./run.cjs");

const PASSED = 0, FAILED = 1, WRONG = 2;

// Opened before anything is sent: a report that cannot be written is found out in time.
async function openReport(filename) {
  try {
    await fs.mkdir(path.dirname(path.resolve(filename)), { recursive: true });
    return await fs.open(filename, "w");
  } catch (error) {
    throw new UsageError(tr`보고서를 쓸 수 없어요: ${filename} (${error.code || error.message})`);
  }
}

// Runs the command and returns its exit code. `stdout` and `stderr` are streams.
async function main(args, { env = process.env, stdout = process.stdout, stderr = process.stderr, version, signal } = {}) {
  setLanguage(languageOf(args, env));
  const handles = [];
  try {
    const options = parseOptions(args);
    if (options.version) { stdout.write(version + "\n"); return PASSED; }
    if (options.help) { (options.wrong ? stderr : stdout).write(helpText()); return options.wrong ? WRONG : PASSED; }

    const collection = await readCollection(options.file);
    const { ride, steps: _saved, dropped } = chooseRide(collection, options.ride);
    const environment = chooseEnvironment(collection, options.environment);
    const given = await fillVariables({ collection, environment, envFile: options.envFile, fromProcess: variablesFrom(env), typed: options.variables });
    const { steps } = chooseRide(collection, ride.id); // With the values just filled in.
    const fileFor = await attachments(steps, options.files);

    const outputs = [];
    for (const [filename, render] of [[options.json, (report) => jsonReport(report, version)], [options.junit, junitReport]]) {
      if (filename === undefined) continue;
      if (filename === "-") { outputs.push([(text) => stdout.write(text), render]); continue; }
      const handle = await openReport(filename);
      handles.push(handle);
      outputs.push([(text) => handle.writeFile(text), render]);
    }
    const screen = [options.json, options.junit].includes("-") ? stderr : stdout;
    const text = textReport({ write: (line) => screen.write(line), color: options.color && screen.isTTY === true && !env.NO_COLOR });

    text.begin({ collection: collection.title, ride: ride.name, environment: environment.name, notes: notesOf({ dropped, empty: emptyVariables(collection, environment, steps) }) });
    const report = await runRide({ collection, environment, ride, steps, given, fileFor, userAgent: `FreeRider/${version}`, signal, onStep: text.step });
    text.end(report);
    for (const [write, render] of outputs) await write(render(report));
    return report.state === "passed" ? PASSED : FAILED;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(error.message + "\n");
    return WRONG;
  } finally {
    for (const handle of handles) await handle.close();
  }
}

module.exports = { main };
