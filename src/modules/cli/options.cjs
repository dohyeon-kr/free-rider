"use strict";

const { parseArgs } = require("node:util");
const { tr } = require("../../i18n.mjs");

// The command was called wrongly: exit code 2, and nothing was sent.
class UsageError extends Error {}

const VARIABLE_PREFIX = "FREE_RIDER_VAR_";
const OPTIONS = {
  ride: { type: "string" },
  env: { type: "string", short: "e" },
  "env-var": { type: "string", multiple: true, default: [] },
  "vars-file": { type: "string" }, // Not --env-file: Node takes that one for itself, even after the script.
  file: { type: "string", multiple: true, default: [] },
  "reporter-json": { type: "string" },
  "reporter-junit": { type: "string" },
  "no-color": { type: "boolean", default: false },
  lang: { type: "string" },
  help: { type: "boolean", short: "h", default: false },
  version: { type: "boolean", short: "v", default: false },
};

// Asked before anything else, because the messages about wrong options need it.
function languageOf(args, env) {
  const at = args.findIndex((arg) => arg === "--lang" || arg.startsWith("--lang="));
  const asked = at < 0 ? "" : args[at].includes("=") ? args[at].slice(7) : args[at + 1];
  return /^ko\b|^ko_/i.test(asked || env.LC_ALL || env.LC_MESSAGES || env.LANG || "") ? "ko" : "en";
}

// "name=value" -> [name, value]. The value may hold more "=".
function pair(text, option, hint) {
  const at = text.indexOf("=");
  if (at < 1) throw new UsageError(tr`${option}에는 ${hint} 모양으로 적어요: ${at < 0 ? text : text.slice(0, at + 1)}`);
  return [text.slice(0, at).trim(), text.slice(at + 1)];
}

function parseOptions(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    const name = /'(-[^' ]*)/.exec(error.message)?.[1] || "";
    if (error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") throw new UsageError(tr`모르는 옵션이에요: ${name}`);
    throw new UsageError(tr`${name} 옵션의 값이 올바르지 않아요.`);
  }
  const { values, positionals } = parsed;
  if (values.help || values.version) return { help: values.help, version: values.version };
  if (!positionals.length) return { help: true, wrong: true };
  const [command, file, ...rest] = positionals;
  if (command !== "run") throw new UsageError(tr`모르는 명령이에요: ${command}. free-rider run <파일>로 실행해요.`);
  if (!file) throw new UsageError(tr("실행할 컬렉션 파일을 적어요. 예: free-rider run open-api.collection.json"));
  if (rest.length) throw new UsageError(tr`파일은 하나만 적어요. 이름에 빈칸이 있으면 따옴표로 감싸요: ${rest.join(" ")}`);
  if (values.lang !== undefined && !["ko", "en"].includes(values.lang)) throw new UsageError(tr("--lang에는 ko나 en을 적어요."));
  if (values["reporter-json"] === "-" && values["reporter-junit"] === "-")
    throw new UsageError(tr("JSON과 JUnit 가운데 하나만 -(표준 출력)로 보낼 수 있어요."));
  return {
    file, ride: values.ride, environment: values.env, varsFile: values["vars-file"], color: !values["no-color"],
    variables: values["env-var"].map((text) => pair(text, "--env-var", tr("이름=값"))),
    files: values.file.map((text) => pair(text, "--file", tr("필드=경로"))),
    json: values["reporter-json"], junit: values["reporter-junit"],
  };
}

const variablesFrom = (env) => Object.entries(env)
  .filter(([name, value]) => name.startsWith(VARIABLE_PREFIX) && name.length > VARIABLE_PREFIX.length && value !== undefined)
  .map(([name, value]) => [name.slice(VARIABLE_PREFIX.length), value]);

// Hangul takes two columns in a terminal.
const columns = (text) => [...text].reduce((sum, char) => sum + (/[\u1100-\u115f\u3000-\u9fff\uac00-\ud7a3]/.test(char) ? 2 : 1), 0);
function helpText() {
  const row = (option, text) => `  ${option}${" ".repeat(Math.max(2, 28 - columns(option)))}${text}\n`;
  return `${tr("저장한 코스를 터미널과 CI에서 실행해요.")}

  free-rider run <${tr("파일").toLowerCase()}> [${tr("옵션").toLowerCase()}]

${tr("파일")}
  ${tr("앱의 Git 연동이나 Export로 저장한 컬렉션 파일이에요. 폴더를 적으면 그 안의 open-api.collection.json을 써요.")}

${tr("옵션")}
${[
    [`--ride <${tr("이름").toLowerCase()}>`, tr("실행할 코스. 코스가 하나면 적지 않아도 돼요.")],
    [`-e, --env <${tr("이름").toLowerCase()}>`, tr("환경. 적지 않으면 컬렉션의 기본 환경을 써요.")],
    [`--env-var <${tr("이름=값")}>`, tr("변수 값을 넣어요. 여러 번 쓸 수 있어요. 비밀값은 여기에 적지 않아요.")],
    [`--vars-file <${tr("경로")}>`, tr("변수 값을 .env 파일에서 읽어요. 출력에서 가려요.")],
    [`--file <${tr("필드=경로")}>`, tr("Multipart 요청에 붙일 파일. 여러 번 쓸 수 있어요.")],
    [`--reporter-json <${tr("경로")}>`, tr("결과를 JSON으로 저장해요. -를 적으면 표준 출력으로 보내요.")],
    [`--reporter-junit <${tr("경로")}>`, tr("결과를 JUnit XML로 저장해요. -를 적으면 표준 출력으로 보내요.")],
    ["--lang <ko|en>", tr("출력 언어")],
    ["--no-color", tr("색 없이 출력해요.")],
    ["-h, --help", tr("도움말")],
    ["-v, --version", tr("버전")],
  ].map(([option, text]) => row(option, text)).join("")}
${tr("비밀값")}
  ${tr`환경 변수 ${VARIABLE_PREFIX}<이름>으로 넣어요. ${VARIABLE_PREFIX}token의 값은 {{token}}에 들어가고, 출력과 보고서에서 가려요.`}

${tr("종료 코드")}
${row("0", tr("모두 통과"))}${row("1", tr("실패한 단계가 있거나 중간에 멈춤"))}${row("2", tr("명령이나 설정이 잘못돼서 아무것도 보내지 않음"))}`;
}

module.exports = { UsageError, VARIABLE_PREFIX, parseOptions, languageOf, variablesFrom, helpText };
