const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { setLanguage } = require("../src/i18n.mjs");
const {
  scriptReference,
  extractScriptReference,
  loadScriptReference,
} = require("../src/modules/docs-reference.cjs");

test("extractScriptReference reads the app marker block", () => {
  const markdown = `# Ref\n\n<!-- free-rider-app-reference:start -->\n\`\`\`text\nreq.url\nctx.log("x")\n\`\`\`\n<!-- free-rider-app-reference:end -->\n`;
  assert.equal(extractScriptReference(markdown), 'req.url\nctx.log("x")');
});

test("extractScriptReference rejects missing markers", () => {
  assert.throws(
    () => extractScriptReference("# Ref"),
    /앱용 Script API 레퍼런스/,
  );
});

test("loadScriptReference fetches the canonical docs source with GET", async () => {
  let call;
  const result = await loadScriptReference(async (url, options) => {
    call = { url, options };
    return {
      ok: true,
      status: 200,
      text: async () =>
        `<!-- free-rider-app-reference:start -->\n\`\`\`text\nreq.method\n\`\`\`\n<!-- free-rider-app-reference:end -->`,
    };
  });

  assert.equal(call.url, scriptReference().source);
  assert.equal(call.options.method, "GET");
  assert.match(call.options.headers.accept, /text\/markdown/);
  assert.deepEqual(result, {
    text: "req.method",
    sourceUrl: scriptReference().source,
    referenceUrl: scriptReference().page,
  });
});

test("the reference comes from the page in the app language", () => {
  assert.match(scriptReference().source, /site\/reference\/script-api\.md$/);
  setLanguage("en");
  try {
    assert.match(scriptReference().source, /site\/en\/reference\/script-api\.md$/);
    assert.equal(scriptReference().page, "https://dohyeon-kr.github.io/free-rider/en/reference/script-api");
  } finally {
    setLanguage("ko");
  }
});

test("both reference pages carry the block the app shows", () => {
  for (const folder of ["", "en/"]) {
    const page = fs.readFileSync(path.join(__dirname, `../docs/site/${folder}reference/script-api.md`), "utf8");
    assert.match(extractScriptReference(page), /ctx\.log/);
  }
});

test("loadScriptReference reports HTTP failures", async () => {
  await assert.rejects(
    loadScriptReference(async () => ({ ok: false, status: 503 })),
    /503/,
  );
});
