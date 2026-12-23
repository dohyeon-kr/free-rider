const { isUtf8 } = require("node:buffer");
const { createHash } = require("node:crypto");
const {runScript}=require("../scripts/index.cjs");
const { prepare, extract, MULTIPART_MARKER } = require("./request.cjs");
const { requestError, cancelled, TIMEOUT_MS } = require("./errors.cjs");
const { tr } = require("../../i18n.mjs");
async function fetchText(url, options = {}, fetcher = fetch) {
  try {
    return await readResponse(url, options, fetcher);
  } catch (error) {
    throw requestError(error, { url, signal: options.signal });
  }
}
// Track keeps this much of a body.
const BODY_LIMIT = 512 * 1024;
// Tells two bodies apart where their text cannot: other bytes than UTF-8 are lost in
// it, and Track cuts long ones off. "" when the text is enough.
const bodyHash = (body) =>
  isUtf8(body) && body.length <= BODY_LIMIT ? "" : createHash("sha256").update(body).digest("hex");
async function readResponse(url, options, fetcher) {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol))
    throw Error(tr("HTTP/HTTPS만 지원합니다."));
  const started = performance.now();
  const response = await fetcher(url, {
    ...options,
    redirect: "error",
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(TIMEOUT_MS)])
      : AbortSignal.timeout(TIMEOUT_MS),
  });
  const headersAt = performance.now();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body || []) {
    bytes += chunk.length;
    if (bytes > 10 * 1024 * 1024) throw Error(tr("응답이 10MB 제한을 넘었습니다."));
    chunks.push(chunk);
  }
  const finishedAt = performance.now();
  const body = Buffer.concat(chunks);
  return {
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers),
    setCookies:
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [],
    body: body.toString("utf8"),
    bodyHash: bodyHash(body),
    bytes,
    timing: {
      waiting: Math.round(headersAt - started),
      download: Math.round(finishedAt - headersAt),
      total: Math.round(finishedAt - started),
    },
  };
}
function isMultipartBody(body) {
  return body?.[MULTIPART_MARKER] === 1 && Array.isArray(body.parts);
}
async function multipartForm(body, resolveFile) {
  if (!isMultipartBody(body)) return body;
  const form = new FormData();
  let totalBytes = 0;
  for (const part of body.parts) {
    if (part.kind !== "file") {
      form.append(part.key, String(part.value ?? ""));
      continue;
    }
    if (typeof resolveFile !== "function")
      throw Error(tr`${part.name || part.key} 파일을 다시 선택하세요.`);
    const file = await resolveFile(part.id, part);
    if (!file?.data)
      throw Error(tr`${part.name || part.key} 파일을 다시 선택하세요.`);
    const data =
      file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    totalBytes += data.byteLength;
    if (totalBytes > 50 * 1024 * 1024)
      throw Error(tr("한 요청에 첨부할 수 있는 파일은 합계 50MB 이하여야 합니다."));
    form.append(
      part.key,
      new Blob([data], {
        type: file.type || part.type || "application/octet-stream",
      }),
      file.name || part.name || "file",
    );
  }
  return form;
}
function fetchHeaders(headers, body) {
  const next = { ...(headers || {}) };
  if (isMultipartBody(body))
    for (const key of Object.keys(next))
      if (key.toLowerCase() === "content-type") delete next[key];
  return next;
}
// What scripts change on the way: variables and logs of one request.
function createCapture() {
  const logs=[],changes={},deleted=new Set();
  return {logs,changes,deleted,add(result) {
    for(const key of result.deleted) {delete changes[key];deleted.add(key);}
    for(const [key,value] of Object.entries(result.changes)) {changes[key]=value;deleted.delete(key);}
    logs.push(...result.logs);
  }};
}
// Everything filled in and the script before the request done: ready to be sent.
async function readyRequest(request, variables, signal, interceptors, environment, captured) {
  let p = prepare(request, variables);
  if(interceptors.enabled) {
    try {
      const before=await runScript(interceptors.before,{req:p,vars:variables,env:environment},signal);
      p=before.req;
      const target=new URL(p.url);
      if(!["http:","https:"].includes(target.protocol) || target.username || target.password) throw Error(tr("Before Request interceptor URL은 인증정보 없는 HTTP/HTTPS 주소여야 합니다."));
      p.method=String(p.method).toUpperCase();
      if(!/^[!#$%&'*+.^_`|~0-9A-Z-]+$/.test(p.method) || ["CONNECT","TRACE","TRACK"].includes(p.method)) throw Error(tr("지원하지 않는 HTTP 메서드입니다."));
      if(["GET","HEAD"].includes(p.method)) p.body=undefined;
      captured.add(before);
    } catch(error) {
      if(signal?.aborted)throw Error(cancelled());
      throw Error("Before Request interceptor: "+error.message);
    }
  }
  return { ...p, headers: fetchHeaders(p.headers, p.body) };
}
// The values to take out of an answer, and the script after it.
async function readAnswer(request, p, response, variables, signal, interceptors, environment, captured) {
  let scriptError;
  let values={};
  try { values =
    response.status >= 200 &&
    response.status < 300 &&
    Object.keys(request.extract || {}).length
      ? extract(response.body, request.extract)
      : {};
  } catch(error) {scriptError=tr`응답 추출: ${error.message}`;}
  if(interceptors.enabled) {
    try {
      const afterVars={...variables,...captured.changes,...values};
      for(const key of captured.deleted)delete afterVars[key];
      const after=await runScript(interceptors.after,{req:p,res:response,vars:afterVars,env:environment},signal);
      captured.add(after);
    } catch(error) {scriptError="After Response interceptor: "+error.message;}
  }
  return { scriptError, values };
}
async function execute(request, variables, signal, interceptors = {}, environment = variables, resolveFile, fetcher = fetch, beforeSend) {
  let start = performance.now();
  const captured = createCapture();
  const p = await readyRequest(request, variables, signal, interceptors, environment, captured);
  if (beforeSend) {
    // Asking a person may take a while; that is not the server's time.
    await beforeSend({ url: p.url, method: p.method, headers: p.headers, body: p.body });
    if (signal?.aborted) throw Error(cancelled());
    start = performance.now();
  }
  const response = await fetchText(p.url, {
    method: p.method,
    headers: p.headers,
    body: await multipartForm(p.body, resolveFile),
    signal,
  }, fetcher);
  const { scriptError, values } = await readAnswer(request, p, response, variables, signal, interceptors, environment, captured);
  const { logs, changes, deleted } = captured;
  return {
    ...response,
    request: {
      url: p.url,
      method: p.method,
      headers: p.headers,
      body: p.body,
    },
    scriptError,logs,deleted:[...deleted],
    elapsed: Math.round(performance.now() - start),
    variables: Object.fromEntries(Object.entries({...values,...changes}).filter(([key])=>!deleted.has(key))),
  };
}
module.exports = { fetchText, execute, createCapture, readyRequest, readAnswer, multipartForm, isMultipartBody };
