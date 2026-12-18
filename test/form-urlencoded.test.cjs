const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { prepare, FORM_URLENCODED } = require("../src/modules/runner/request.cjs");
const { execute } = require("../src/modules/runner/index.cjs");

const base64Token = "ab+cd/ef==";

function formRequest(extra = {}) {
  return {
    method: "POST",
    url: "https://api.example.com/oauth/token",
    headers: [],
    bodyType: "form-urlencoded",
    form: [
      { key: "grant_type", value: "client_credentials", enabled: true },
      { key: "assertion", value: base64Token, enabled: true },
      { key: "q", value: "a & b c", enabled: true },
      { key: "name", value: "한글 이름", enabled: true },
      { key: "skipped", value: "x", enabled: false },
    ],
    ...extra,
  };
}

test("form-urlencoded bodies encode + / = & spaces and Korean as application/x-www-form-urlencoded", () => {
  const prepared = prepare(formRequest(), {});
  assert.equal(
    prepared.body,
    "grant_type=client_credentials" +
      "&assertion=ab%2Bcd%2Fef%3D%3D" +
      "&q=a+%26+b+c" +
      "&name=%ED%95%9C%EA%B8%80+%EC%9D%B4%EB%A6%84",
  );
  const decoded = new URLSearchParams(prepared.body);
  assert.equal(decoded.get("assertion"), base64Token);
  assert.equal(decoded.get("q"), "a & b c");
  assert.equal(decoded.get("name"), "한글 이름");
  assert.equal(decoded.has("skipped"), false);
  assert.equal(prepared.headers["Content-Type"], FORM_URLENCODED);
  assert.equal(FORM_URLENCODED, "application/x-www-form-urlencoded");
});

test("form-urlencoded keys and values are interpolated before they are encoded", () => {
  const prepared = prepare(
    formRequest({
      form: [
        { key: "{{field}}", value: "{{secret}}", enabled: true },
        { key: "literal", value: "{{secret}}&x=1", enabled: true },
      ],
    }),
    { field: "client_secret", secret: "p+q/r=" },
  );
  assert.equal(prepared.body, "client_secret=p%2Bq%2Fr%3D&literal=p%2Bq%2Fr%3D%26x%3D1");
});

test("form-urlencoded accepts object rows like headers and query", () => {
  const prepared = prepare(formRequest({ form: { a: "1+1", b: "x/y" } }), {});
  assert.equal(prepared.body, "a=1%2B1&b=x%2Fy");
});

test("a user supplied Content-Type is respected for form-urlencoded bodies", () => {
  const prepared = prepare(
    formRequest({
      headers: [{ key: "content-type", value: "application/x-www-form-urlencoded; charset=EUC-KR", enabled: true }],
    }),
    {},
  );
  assert.deepEqual(
    Object.keys(prepared.headers).filter((key) => key.toLowerCase() === "content-type"),
    ["content-type"],
  );
  assert.equal(prepared.headers["content-type"], "application/x-www-form-urlencoded; charset=EUC-KR");
});

test("a disabled user Content-Type row does not block the automatic header", () => {
  const prepared = prepare(
    formRequest({
      headers: [{ key: "Content-Type", value: "text/plain", enabled: false }],
    }),
    {},
  );
  assert.equal(prepared.headers["Content-Type"], FORM_URLENCODED);
});

test("GET and HEAD form-urlencoded requests send neither a body nor an automatic Content-Type", () => {
  for (const method of ["GET", "HEAD"]) {
    const prepared = prepare(formRequest({ method }), {});
    assert.equal(prepared.body, undefined);
    assert.equal(prepared.headers["Content-Type"], undefined);
  }
});

test("a form-urlencoded request without saved rows sends an empty body", () => {
  const prepared = prepare(formRequest({ form: undefined, body: "{\"ignored\":true}" }), {});
  assert.equal(prepared.body, "");
  assert.equal(prepared.headers["Content-Type"], FORM_URLENCODED);
});

test("existing json/text requests are prepared exactly as before even if they carry form rows", () => {
  const legacy = { method: "POST", url: "https://api.example.com/x", headers: [], body: "a+b=c" };
  assert.deepEqual(prepare(legacy, {}), {
    url: "https://api.example.com/x",
    method: "POST",
    headers: {},
    body: "a+b=c",
  });
  const text = prepare({ ...legacy, bodyType: "text", form: [{ key: "x", value: "y" }] }, {});
  assert.equal(text.body, "a+b=c");
  assert.equal(text.headers["Content-Type"], undefined);
});

test("form-urlencoded bodies reach a real HTTP server intact", async (t) => {
  let received;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received = { headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
      res.setHeader("Content-Type", "application/json");
      res.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}/token`;

  const result = await execute(formRequest({ url }), {});
  assert.equal(result.status, 200);
  assert.equal(received.headers["content-type"], FORM_URLENCODED);
  const decoded = new URLSearchParams(received.body);
  assert.equal(decoded.get("assertion"), base64Token);
  assert.equal(decoded.get("q"), "a & b c");
  assert.equal(decoded.get("name"), "한글 이름");
  assert.equal(result.request.body, received.body);

  await execute(
    formRequest({
      url,
      headers: [{ key: "Content-Type", value: "application/x-www-form-urlencoded;charset=UTF-8", enabled: true }],
    }),
    {},
  );
  assert.equal(received.headers["content-type"], "application/x-www-form-urlencoded;charset=UTF-8");
  assert.equal(new URLSearchParams(received.body).get("assertion"), base64Token);
});

test("OpenAPI re-sync keeps form-urlencoded rows the user added to a synced request", () => {
  const { synchronize } = require("../src/modules/sync/index.cjs");
  const generated = [
    { id: "POST /token", method: "POST", url: "{{baseUrl}}/token", query: {}, headers: {}, body: "{}" },
  ];
  const [first] = synchronize([], generated).requests;
  const edited = {
    ...first,
    bodyType: "form-urlencoded",
    form: [{ key: "assertion", value: base64Token, enabled: true }],
  };
  const [merged] = synchronize([edited], structuredClone(generated)).requests;
  assert.equal(merged.bodyType, "form-urlencoded");
  assert.deepEqual(merged.form, edited.form);
  const [untouched] = synchronize([first], structuredClone(generated)).requests;
  assert.equal(Object.hasOwn(untouched, "form"), false);
});
