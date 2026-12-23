const { rows } = require("./context.cjs");
const { parseJsonExact } = require("./json-text.mjs");
const { tr } = require("../../i18n.mjs");
const { missingVariable, VARIABLE } = require("../env/active.mjs");
const MULTIPART_MARKER = "__freeRiderMultipart";
const FORM_URLENCODED = "application/x-www-form-urlencoded";

// A short text can name the same long value many times over, and parameters can
// name each other twice in a row. Filled in, that would be more than fits in memory.
const MAX_FILLED = 100_000_000, MAX_PARAMETER = 10_000_000;
function interpolateWith(value, resolve, limit = MAX_FILLED) {
  let size = 0;
  return String(value).replace(VARIABLE, (_, key) => {
    const text = String(resolve(key.trim()));
    size += text.length;
    if (size > limit) throw Error(tr("변수를 채운 값이 너무 길어요. 서로를 되풀이해서 부르는 파라미터나 아주 긴 값이 있는지 확인해 주세요."));
    return text;
  });
}
function interpolate(value, variables = {}) {
  return interpolateWith(value, (key) => {
    if (!Object.hasOwn(variables, key))
      throw missingVariable(key, tr`환경변수 ${key}를 설정하세요.`);
    return variables[key];
  });
}
function parameterLocations(request) {
  return new Map(
    (request?.openapi?.parameters || [])
      .filter((parameter) => parameter?.name)
      .map((parameter) => [String(parameter.name), parameter.in || "query"]),
  );
}
function urlTemplateKeys(request) {
  const keys = new Set();
  const target = String(request?.url || "").split(/[?#]/, 1)[0];
  for (const match of target.matchAll(VARIABLE)) keys.add(match[1].trim());
  return keys;
}
function resolveRequestVariables(request, variables = {}) {
  const raw = new Map(
    rows(request?.query).filter(([, value]) => value !== ""),
  );
  const resolved = Object.create(null);
  const resolving = new Set();

  function resolveParameter(key) {
    if (Object.hasOwn(resolved, key)) return resolved[key];
    if (!raw.has(key)) {
      if (!Object.hasOwn(variables, key))
        throw missingVariable(key, tr`환경변수 ${key}를 설정하세요.`);
      return variables[key];
    }
    if (resolving.has(key))
      throw Error(tr`파라미터 ${key}에 순환 참조가 있습니다.`);
    resolving.add(key);
    const value = interpolateWith(raw.get(key), (nested) => {
      if (nested !== key && raw.has(nested)) return resolveParameter(nested);
      return interpolate(`{{${nested}}}`, variables);
    }, MAX_PARAMETER);
    resolving.delete(key);
    resolved[key] = value;
    return value;
  }

  for (const key of raw.keys()) resolveParameter(key);
  return { ...variables, ...resolved };
}
function resolveRequestTarget(request, variables = {}) {
  const scopedVariables = resolveRequestVariables(request, variables);
  const locations = parameterLocations(request);
  const templateKeys = urlTemplateKeys(request);
  return {
    url: interpolate(request?.url || "", scopedVariables),
    variables: scopedVariables,
    parameters: rows(request?.query)
      .filter(([, value]) => value !== "")
      .map(([key, value]) => ({
        key,
        value: interpolate(value, scopedVariables),
        location: locations.get(key) || (templateKeys.has(key) ? "path" : "query"),
      })),
  };
}
function prepareMultipart(body, variables) {
  let config;
  try {
    config = JSON.parse(body || "{}");
  } catch {
    throw Error(tr("multipart 본문 설정을 읽을 수 없습니다."));
  }
  if (config?.[MULTIPART_MARKER] !== 1 || !Array.isArray(config.parts))
    throw Error(tr("multipart 본문 설정이 올바르지 않습니다."));
  return {
    [MULTIPART_MARKER]: 1,
    parts: config.parts
      .filter((part) => part?.enabled !== false)
      .map((part) => {
        const key = interpolate(part.key ?? "", variables).trim();
        if (!key) throw Error(tr("multipart 필드 이름을 입력하세요."));
        if (part.kind === "file") {
          if (!part.id) throw Error(tr`${key} 파일 슬롯이 올바르지 않습니다.`);
          return {
            kind: "file",
            key,
            id: String(part.id),
            name: String(part.file?.name || part.name || "file"),
            type: String(
              part.file?.type || part.type || "application/octet-stream",
            ),
          };
        }
        return {
          kind: "text",
          key,
          value: interpolate(part.value ?? "", variables),
        };
      }),
  };
}
// Interpolate first, then encode, so {{variables}} resolve and values such as
// Base64 (+ / =) arrive byte-for-byte after the server decodes the form.
function encodeForm(form, variables) {
  return new URLSearchParams(
    rows(form).map(([key, value]) => [
      interpolate(key, variables),
      interpolate(value, variables),
    ]),
  ).toString();
}
// The Auth tab wins over a manual header of any letter case. Sending both makes
// fetch join them into one invalid "Bearer a, Bearer b" value.
function applyAuth(headers, auth, variables) {
  if (!["bearer", "basic", "oauth2"].includes(auth?.type)) return;
  // send.cjs gets the token first. It is used as it came: {{names}} in it mean nothing.
  if (auth.type === "oauth2" && !auth.accessToken) throw Error(tr("OAuth 2.0 토큰이 없어요. Auth 탭에서 토큰 받기를 눌러 로그인해요."));
  for (const key of Object.keys(headers))
    if (key.toLowerCase() === "authorization") delete headers[key];
  headers.Authorization = auth.type === "oauth2"
    ? "Bearer " + auth.accessToken
    : auth.type === "bearer"
      ? "Bearer " + interpolate(auth.token || "{{token}}", variables)
      : "Basic " +
        Buffer.from(
          interpolate(auth.username || "", variables) +
            ":" +
            interpolate(auth.password || "", variables),
        ).toString("base64");
}
function prepare(request, variables) {
  const target = resolveRequestTarget(request, variables);
  const scopedVariables = target.variables;
  let url;
  try { url = new URL(target.url); }
  catch { throw Error(tr("요청 URL이 올바르지 않습니다. URL 또는 baseUrl 환경변수를 https://호스트 형태의 절대 주소로 설정하세요.")); }
  if (!["http:", "https:"].includes(url.protocol))
    throw Error(tr("HTTP/HTTPS URL만 사용할 수 있습니다."));
  if (url.username || url.password)
    throw Error(tr("URL 대신 Authorization 헤더를 사용하세요."));
  for (const parameter of target.parameters)
    if (parameter.location !== "path")
      url.searchParams.append(parameter.key, parameter.value);
  const headers = Object.fromEntries(
    rows(request.headers).map(([k, v]) => [k, interpolate(v, scopedVariables)]),
  );
  if (
    request.auth &&
    !Object.keys(headers).some((k) => k.toLowerCase() === "authorization")
  ) {
    if (!scopedVariables.token)
      throw missingVariable("token",
        tr("먼저 인증 요청으로 token을 추출하거나 환경변수에 설정하세요."),
      );
    headers.Authorization = `Bearer ${scopedVariables.token}`;
  }
  applyAuth(headers, request.authConfig, scopedVariables);
  const method = String(request.method).toUpperCase();
  if (!/^[!#$%&'*+.^_`|~0-9A-Z-]+$/.test(method))
    throw Error(tr("올바른 HTTP 메서드를 입력하세요."));
  if (["CONNECT", "TRACE", "TRACK"].includes(method))
    throw Error(tr`${method}는 현재 전송 엔진에서 지원하지 않습니다.`);
  const hasBody = !["GET", "HEAD"].includes(method);
  if (
    hasBody &&
    request.bodyType === "form-urlencoded" &&
    !Object.keys(headers).some((key) => key.toLowerCase() === "content-type")
  )
    headers["Content-Type"] = FORM_URLENCODED;
  return {
    url: url.toString(),
    method,
    headers,
    body: !hasBody
      ? undefined
      : request.bodyType === "multipart"
        ? prepareMultipart(request.body, scopedVariables)
        : request.bodyType === "form-urlencoded"
          ? encodeForm(request.form, scopedVariables)
          : interpolate(request.body || "", scopedVariables),
  };
}
// "$.items[0].id" (what Track copies) → ["items", "0", "id"]
function jsonPathKeys(path) {
  return [...path.replace(/^\$/, "").matchAll(/\["((?:[^"\\]|\\.)*)"\]|\[(\d+)\]|[^.[\]]+/g)].map(
    ([part, quoted, index]) =>
      quoted !== undefined ? JSON.parse(`"${quoted}"`) : (index ?? part),
  );
}
function extract(body, mapping) {
  const result = {};
  const json = parseJsonExact(body);
  // Into objects and lists only. A letter or the length of a text is not a value of
  // the response, and would tell an AI tool piece by piece what is hidden from it.
  const read = (keys) => keys.reduce((v, k) => v !== null && typeof v === "object" && Object.hasOwn(v, k) ? v[k] : undefined, json);
  for (const [key, path] of Object.entries(mapping || {})) {
    if (["__proto__", "constructor", "prototype"].includes(key))
      throw Error(tr("잘못된 변수 이름입니다."));
    // Keep the original dotted form first so existing mappings never change.
    const value = read(String(path).split(".")) ?? read(jsonPathKeys(String(path)));
    if (value === undefined || typeof value === "object")
      throw Error(tr`응답에서 ${path} 값을 찾을 수 없습니다.`);
    result[key] = String(value);
  }
  return result;
}
// The names on the way to a value, to tell what kind of value it is.
const pathNames = (path) => jsonPathKeys(String(path));
module.exports = {
  pathNames,
  interpolate,
  resolveRequestVariables,
  resolveRequestTarget,
  prepare,
  applyAuth,
  prepareMultipart,
  encodeForm,
  extract,
  MULTIPART_MARKER,
  FORM_URLENCODED,
};
