"use strict";

const { tr } = require("../../i18n.mjs");

const BODY_IN_FILE = 4000, BODY_ON_SCREEN = 300;
const cut = (text, most) => text.length > most ? text.slice(0, most) + "…" : text;
// A server decides what is in a response. It must not move the cursor of a
// terminal or give GitHub Actions a command (a line with "::name::" or "##[name]").
const oneLine = (text) => String(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").replaceAll("##[", "## [").trim();

// What went wrong in a step, for people: the first line says it, the rest helps.
const problemsOf = (step) => [
  step.error || (step.status >= 400 ? `HTTP ${step.status} ${step.statusText}`.trim() : ""),
  step.scriptError,
].filter(Boolean).map(oneLine);

function textReport({ write, color }) {
  const paint = (code) => (text) => color ? `\u001b[${code}m${text}\u001b[0m` : text;
  const green = paint(32), red = paint(31), dim = paint(2), bold = paint(1), yellow = paint(33);
  const detail = (text) => write(`     ${dim("│")} ${text}\n`);
  const show = (step, number) => {
    const mark = { passed: green("✓"), failed: red("✗"), notRun: dim("-") }[step.state];
    const result = step.state === "notRun" ? dim(tr("실행하지 않음"))
      : `${step.status ? step.status : tr("응답 없음")} ${dim(`${step.elapsed} ms`)}`;
    write(`  ${mark} ${number}. ${oneLine(step.name) || tr("이름 없음")}  ${dim(oneLine(step.method))}  ${result}\n`);
    if (step.state === "failed") {
      if (step.url) detail(oneLine(step.url));
      for (const problem of problemsOf(step)) detail(red(problem));
      if (step.body) detail(dim(cut(oneLine(step.body), BODY_ON_SCREEN)));
    }
    for (const line of step.logs) detail(dim(oneLine(line)));
  };
  return {
    begin({ collection, ride, environment, notes }) {
      write(`${bold(`Ride: ${oneLine(ride)}`)}\n${dim(tr`컬렉션 ${oneLine(collection)} · 환경 ${oneLine(environment)}`)}\n`);
      for (const note of notes) write(yellow(`! ${oneLine(note)}`) + "\n");
      write("\n");
    },
    step: show,
    end(report) {
      report.steps.forEach((step, index) => { if (step.state === "notRun") show(step, index + 1); });
      const state = { passed: green(tr("통과")), failed: red(tr("실패")), stopped: yellow(tr("중지됨")) }[report.state];
      write(`\n${bold(state)}  ${[
        tr`${report.total}단계 가운데 통과 ${report.passed}`, ...(report.failed ? [tr`실패 ${report.failed}`] : []),
        ...(report.notRun ? [tr`실행 안 함 ${report.notRun}`] : []), `${report.elapsed} ms`,
      ].join(" · ")}\n`);
    },
  };
}

function jsonReport(report, version) {
  return JSON.stringify({
    formatVersion: 1, freeRider: version, ...report,
    steps: report.steps.map((step, index) => ({ number: index + 1, ...step, ...(step.body === undefined ? {} : { body: cut(step.body, BODY_IN_FILE) }) })),
  }, null, 2) + "\n";
}

// XML 1.0 has no way to write most control characters.
const xml = (text) => String(text).toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replace(/[&<>"'\n\r\t]/g, (char) => `&#${char.charCodeAt(0)};`);
const seconds = (ms) => (ms / 1000).toFixed(3);

// The form that Jenkins, GitLab and the GitHub actions for test reports read.
function junitReport(report) {
  const errors = report.steps.filter((step) => step.state === "failed" && !step.status).length;
  const counts = `tests="${report.total}" failures="${report.failed - errors}" errors="${errors}" skipped="${report.notRun}" time="${seconds(report.elapsed)}"`;
  const cases = report.steps.map((step, index) => {
    const head = `    <testcase name="${xml(`${index + 1}. ${step.name}`)}" classname="${xml(`${report.collection}.${report.ride}`)}" time="${seconds(step.elapsed)}"`;
    if (step.state === "passed") return head + "/>";
    if (step.state === "notRun") return `${head}>\n      <skipped/>\n    </testcase>`;
    const [problem = "", ...more] = problemsOf(step), kind = step.status ? "failure" : "error";
    const text = [`${step.method} ${step.url}`, problem, ...more, cut(step.body || "", BODY_IN_FILE)].filter(Boolean).join("\n");
    return `${head}>\n      <${kind} message="${xml(problem)}" type="${step.scriptError ? "ScriptError" : step.status ? `HTTP ${step.status}` : "RequestError"}">${xml(text)}</${kind}>\n    </testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="Free Rider" ${counts}>
  <testsuite name="${xml(`${report.collection} · ${report.ride}`)}" ${counts} timestamp="${report.startedAt.slice(0, 19)}">
    <properties>
      <property name="environment" value="${xml(report.environment)}"/>
    </properties>
${cases.join("\n")}
  </testsuite>
</testsuites>
`;
}

module.exports = { textReport, jsonReport, junitReport };
