"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { setLanguage, tr } = require("../../i18n.mjs");
const { UsageError, helpText, languageOf, parseOptions, variablesFrom } = require("./options.cjs");
const { attachments, chooseEnvironment, chooseRide, emptyVariables, fillVariables, notesOf, readCollection } = require("./setup.cjs");
const { jsonReport, junitReport, textReport } = require("./report.cjs");
const { runRide } = require("./run.cjs");

const PASSED = 0, FAILED = 1, WRONG = 2;

const cannotWrite = (filename, error) => tr`보고서를 쓸 수 없어요: ${filename} (${error.code || error.message})`;
// Tried before anything is sent: a report that cannot be written is found out in
// time. Leaves no empty file, and an old report as it is, in case there is no
// result. Returns the real path.
async function tryReport(filename) {
  try {
    await fs.mkdir(path.dirname(filename), { recursive: true });
    const old = await fs.stat(filename).catch(() => null);
    if (old && !old.isFile() && !old.isDirectory()) return filename; // A device or a pipe.
    await (await fs.open(filename, "a")).close();
    const real = await fs.realpath(filename);
    if (!old) await fs.unlink(real);
    return real;
  } catch (error) {
    throw new UsageError(cannotWrite(filename, error));
  }
}

// Everything that is known before the first request.
async function prepare(options, env) {
  try {
    const collection = await readCollection(options.file);
    const { ride, dropped } = chooseRide(collection, options.ride);
    const environment = chooseEnvironment(collection, options.environment);
    const given = await fillVariables({ collection, environment, varsFile: options.varsFile, fromProcess: variablesFrom(env), typed: options.variables });
    const { steps } = chooseRide(collection, ride.id); // With the values just filled in.
    const fileFor = await attachments(steps, options.files);
    return { collection, ride, environment, given, steps, fileFor, notes: notesOf({ dropped, empty: emptyVariables(collection, environment, steps) }) };
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(tr`파일이 올바르지 않아요: ${options.file} (${error.message})`); // Something in it has another shape.
  }
}

// Runs the command and returns its exit code. `stdout` and `stderr` are streams.
async function main(args, { env = process.env, stdout = process.stdout, stderr = process.stderr, version, signal } = {}) {
  setLanguage(languageOf(args, env));
  try {
    const options = parseOptions(args);
    if (options.version) { stdout.write(version + "\n"); return PASSED; }
    if (options.help) { (options.wrong ? stderr : stdout).write(helpText()); return options.wrong ? WRONG : PASSED; }

    const { collection, ride, environment, given, steps, fileFor, notes } = await prepare(options, env);
    const outputs = [], places = new Set();
    for (const [filename, render] of [[options.json, (report) => jsonReport(report, version)], [options.junit, junitReport]]) {
      if (filename === undefined) continue;
      if (filename === "-") { outputs.push([(text) => stdout.write(text), render]); continue; }
      const place = await tryReport(path.resolve(filename));
      if (places.has(place)) throw new UsageError(tr("JSON과 JUnit은 서로 다른 파일에 저장해요."));
      places.add(place);
      outputs.push([(text) => fs.writeFile(filename, text).catch((error) => { throw Error(cannotWrite(filename, error)); }), render]);
    }
    const screen = [options.json, options.junit].includes("-") ? stderr : stdout;
    const text = textReport({ write: (line) => screen.write(line), color: options.color && screen.isTTY === true && !env.NO_COLOR });

    text.begin({ collection: collection.title, ride: ride.name, environment: environment.name, notes });
    const report = await runRide({ collection, environment, ride, steps, given, fileFor, userAgent: `FreeRider/${version}`, signal, onStep: text.step });
    text.end(report);
    for (const [write, render] of outputs) await write(render(report));
    return report.state === "passed" ? PASSED : FAILED;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(error.message + "\n");
    return WRONG;
  }
}

module.exports = { main };
