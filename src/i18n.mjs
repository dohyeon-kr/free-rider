import { ENGLISH } from "./english.mjs";

// The source text is Korean and doubles as the key for its English version.
// Only the app's own words go through tr(): names, response text and anything
// written to a file stay as they are in every language.
let chosen = "";

// Pages say their language in <html lang>. The main process and worker threads
// have no page, so they are told here.
export function setLanguage(value) {
  chosen = value === "en" ? "en" : "ko";
}
export const language = () =>
  chosen || (globalThis.document?.documentElement?.lang === "en" ? "en" : "ko");

// Call it as tr("저장") or, with values inside, as tr`${name} 폴더를 삭제할까요?`.
// The second one is looked up as "{0} 폴더를 삭제할까요?". English entries may
// move the values around and pick a word by number: "{0} {0|request|requests}".
export function tr(text, ...values) {
  const key = typeof text === "string"
    ? text
    : text.reduce((all, part, index) => `${all}{${index - 1}}${part}`);
  const label = language() === "en" && Object.hasOwn(ENGLISH, key) ? ENGLISH[key] : key;
  if (!values.length) return label;
  return label.replace(/\{(\d+)(?:\|([^|}]*)\|([^}]*))?\}/g, (all, index, one, many) =>
    one === undefined ? String(values[index]) : Number(values[index]) === 1 ? one : many);
}

// For dates and numbers. Korean keeps following the system, as it always has.
export const locale = () => (language() === "en" ? "en-US" : undefined);
