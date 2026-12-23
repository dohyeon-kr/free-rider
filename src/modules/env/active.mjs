// A variable that is switched off keeps its value in `values`, and only its name
// goes into `disabled`. Earlier versions ignore that list, so they still show and
// save every value. The list stays on this computer; share.mjs does not copy it.
import { tr } from "../../i18n.mjs";

// {{name}} in a request. `\s*([^{}]+?)\s*` would take minutes for "{{" and many
// spaces, so the spaces are trimmed off the name afterwards.
export const VARIABLE = /\{\{([^{}]+)\}\}/g;

export function isOff(environment, key) {
  return Array.isArray(environment?.disabled) && environment.disabled.includes(key);
}

export function setOff(environment, keys) {
  if (keys.length) environment.disabled = keys;
  else delete environment.disabled;
}

// What requests, scripts and the Mock Upstream may use.
export function activeValues(environment) {
  return Object.fromEntries(
    Object.entries(environment?.values || {}).filter(([key]) => !isOff(environment, key)),
  );
}

export function missingVariable(key, message) {
  return Object.assign(Error(message), { missingVariable: key });
}

// "Set X" would be confusing when X has a value and is only switched off.
export function explainOff(error, environment) {
  const key = error?.missingVariable;
  if (key && isOff(environment, key))
    error.message = tr`${environment.name || ""} 환경에서 ${key} 변수를 꺼 두어 값이 없습니다. 환경변수 화면에서 다시 켜세요.`;
  return error;
}

// Names that are off but written in the request or its interceptors.
export function offVariablesUsed(environment, request, interceptors) {
  const template = JSON.stringify(request ?? "");
  const scripts = interceptors?.enabled ? `${interceptors.before}\n${interceptors.after}` : "";
  const templateNames = new Set([...template.matchAll(VARIABLE)].map((match) => match[1].trim()));
  return (Array.isArray(environment?.disabled) ? environment.disabled : []).filter((key) =>
    templateNames.has(key) || ['"', "'", "`"].some((quote) => scripts.includes(quote + key + quote)));
}
