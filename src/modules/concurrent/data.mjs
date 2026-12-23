// A list where each request takes its own line: CSV with a header line, or a JSON array of objects.
import { tr } from "../../i18n.mjs";
import { MOST_REQUESTS } from "./options.mjs";

const LONGEST = 5 * 1024 * 1024;

export function parseRows(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  if (!source.trim()) return [];
  if (source.length > LONGEST) throw Error(tr("목록은 5MB 이하여야 해요."));
  const rows = /^\s*[[{]/.test(source) ? fromJson(source) : fromCsv(source);
  return readRows(rows);
}

// Also for rows that are objects already (MCP).
export function readRows(rows) {
  if (!Array.isArray(rows)) throw Error(tr("JSON 목록은 [{...}, {...}] 모양이어야 해요."));
  if (rows.length > MOST_REQUESTS) throw Error(tr`목록은 ${MOST_REQUESTS}줄까지 쓸 수 있어요.`);
  return rows.map((row, at) => {
    if (!row || typeof row !== "object" || Array.isArray(row) || isRaw(row)) throw Error(tr`목록의 ${at + 1}번째가 {"이름": "값"} 모양이 아니에요.`);
    return Object.fromEntries(Object.entries(row).map(([name, value]) => {
      const key = name.trim();
      if (!key || /[{}]/.test(key) || ["__proto__", "constructor", "prototype"].includes(key)) throw Error(tr`목록의 이름 "${name}"은 변수로 쓸 수 없어요.`);
      if (isRounded(value)) throw Error(tr`목록의 ${at + 1}번째 "${name}"에 있는 숫자는 너무 커서 정확히 보낼 수 없어요. 따옴표로 감싸서 글자로 넣어요.`);
      return [key, value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)];
    }));
  });
}

// A number as it was written: 9007199254740993 would become 9007199254740992, and 1.10 become 1.1.
const isRaw = (value) => JSON.isRawJSON?.(value) === true;
const asWritten = (_name, value, context) => typeof value === "number" && context?.source && JSON.rawJSON ? JSON.rawJSON(context.source) : value;
// Whoever made this number has read it already, and not exactly.
const isRounded = (value) => typeof value === "number" ? Number.isInteger(value) && !Number.isSafeInteger(value)
  : !!value && typeof value === "object" && !isRaw(value) && Object.values(value).some(isRounded);

function fromJson(source) {
  let value;
  try { value = JSON.parse(source, asWritten); } catch (error) { throw Error(tr`JSON 목록을 읽지 못했어요. ${error.message}`); }
  return Array.isArray(value) ? value : [value];
}

function fromCsv(source) {
  // Cells copied from a spreadsheet come with tabs.
  const first = source.split(/\r?\n/, 1)[0];
  const lines = readCsv(source, first.includes("\t") && !first.includes(",") ? "\t" : ",");
  const names = lines.shift().cells.map((name) => name.trim());
  if (names.some((name) => !name)) throw Error(tr("CSV 첫 줄에 빈 이름이 있어요. 첫 줄은 변수 이름이에요."));
  if (new Set(names).size !== names.length) throw Error(tr("CSV 첫 줄에 같은 이름이 두 번 있어요."));
  if (!lines.length) throw Error(tr("CSV에 값이 없어요. 첫 줄은 변수 이름이고, 둘째 줄부터 값이에요."));
  return lines.map(({ cells, line }) => {
    if (cells.length > names.length) throw Error(tr`CSV ${line}번째 줄의 칸이 첫 줄보다 많아요. 쉼표가 든 값은 큰따옴표로 감싸요.`);
    return Object.fromEntries(names.map((name, at) => [name, cells[at] ?? ""]));
  });
}

// Quotes may hold commas, line breaks and "" for a quote. Empty lines are skipped.
function readCsv(source, comma) {
  const lines = [];
  let cells = [], cell = "", quoted = false, line = 1, start = 1;
  const endLine = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0].trim()) lines.push({ cells, line: start });
    cells = [];
    cell = "";
  };
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (char === "\n") line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[at + 1] === '"') { cell += '"'; at++; }
      else quoted = false;
    } else if (char === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (char === comma) { cells.push(cell); cell = ""; }
    else if (char === "\n") { endLine(); start = line; }
    else if (char !== "\r") cell += char;
  }
  if (quoted) throw Error(tr`CSV ${start}번째 줄의 큰따옴표가 닫히지 않았어요.`);
  endLine();
  return lines;
}
