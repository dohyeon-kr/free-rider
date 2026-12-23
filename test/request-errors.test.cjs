const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { fetchText, execute } = require("../src/modules/runner/index.cjs");
const { requestError, cancelled } = require("../src/modules/runner/errors.cjs");

async function serve(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

test("Chromium network codes say what went wrong and keep the original code", () => {
  for (const [raw, expected] of [
    ["net::ERR_CONNECTION_REFUSED", /api\.test:8080.*연결할 수 없습니다.*ERR_CONNECTION_REFUSED/s],
    ["net::ERR_NAME_NOT_RESOLVED", /api\.test.*주소를 찾을 수 없습니다.*ERR_NAME_NOT_RESOLVED/s],
    ["net::ERR_CERT_AUTHORITY_INVALID", /인증서.*ERR_CERT_AUTHORITY_INVALID/s],
    ["net::ERR_SSL_PROTOCOL_ERROR", /http:\/\/.*ERR_SSL_PROTOCOL_ERROR/s],
    ["net::ERR_SOMETHING_NEW", /ERR_SOMETHING_NEW/],
    ["Attempted to redirect, but redirect policy was 'error'", /리다이렉트.*따라가지 않습니다/s],
  ])
    assert.match(requestError(Error(raw), { url: "http://api.test:8080/a?key=secret" }).message, expected);
});

test("a translated error never repeats the query string", () => {
  const { message } = requestError(Error("net::ERR_CONNECTION_REFUSED"), { url: "http://api.test/a?key=secret" });
  assert.doesNotMatch(message, /secret/);
});

test("messages the app wrote itself pass through unchanged", () => {
  const error = Error("응답이 10MB 제한을 넘었습니다.");
  assert.equal(requestError(error, { url: "http://api.test" }), error);
});

test("a Node error without a name of its own shows its cause", () => {
  const failed = (cause) => requestError(TypeError("fetch failed", { cause }), { url: "http://api.test/a?key=secret" }).message;
  assert.match(failed(Error("expect header not supported")), /보내지 못했습니다\. \(expect header not supported\)/);
  assert.match(failed(Object.assign(new AggregateError([]), { code: "EHOSTUNREACH" })), /보내지 못했습니다\. \(EHOSTUNREACH\)/);
  assert.match(failed(undefined), /^요청을 보내지 못했습니다\.$/);
});

test("a header the browser cannot send is explained", () => {
  assert.match(
    requestError(TypeError("Cannot convert argument to a ByteString because the character at index 0 has a value of 54620 which is greater than 255.")).message,
    /헤더.*영문/s,
  );
});

test("cancelling is reported as cancelling, a redirect as a redirect", async (t) => {
  const base = await serve(t, (req, res) => {
    if (req.url === "/redirect") { res.writeHead(302, { Location: "/x" }); res.end(); }
  });
  const controller = new AbortController();
  const pending = fetchText(base + "/slow", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { message: cancelled() });
  await assert.rejects(fetchText(base + "/redirect"), /리다이렉트/);
});

test("cancelling while the body is still arriving is also a cancel", async (t) => {
  const base = await serve(t, (_req, res) => { res.writeHead(200); res.write("partial"); });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 60);
  await assert.rejects(fetchText(base, { signal: controller.signal }), { message: cancelled() });
});

test("an endless interceptor names the time limit and a cancelled one is a cancel", async () => {
  const request = { method: "GET", url: "http://127.0.0.1:9/" };
  await assert.rejects(
    execute(request, {}, undefined, { enabled: true, before: "while(true){}" }),
    /Before Request interceptor.*1\.5초/s,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    execute(request, {}, controller.signal, { enabled: true, before: "while(true){}" }),
    { message: cancelled() },
  );
});

test("the names that Node uses say the same as those of the app", () => {
  for (const [cause, expected] of [
    [{ code: "UND_ERR_CONNECT_TIMEOUT" }, /응답이 없습니다.*ERR_CONNECTION_TIMED_OUT/],
    [{ code: "UND_ERR_SOCKET" }, /연결을 끊었습니다.*ERR_CONNECTION_CLOSED/],
    [{ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }, /인증서.*ERR_CERT_AUTHORITY_INVALID/],
    [{ code: "ERR_SSL_WRONG_VERSION_NUMBER" }, /http:\/\/.*ERR_SSL_PROTOCOL_ERROR/],
    [Error("bad port"), /포트.*ERR_UNSAFE_PORT/],
  ])
    assert.match(requestError(TypeError("fetch failed", { cause }), { url: "https://api.test" }).message, expected);
});
