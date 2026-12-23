const { language, tr } = require("../i18n.mjs");

// The guide keeps its English pages under /en/ with the same names.
function scriptReference() {
  const page = `${language() === "en" ? "en/" : ""}reference/script-api`;
  return {
    source: `https://raw.githubusercontent.com/dohyeon-kr/free-rider/main/docs/site/${page}.md`,
    page: `https://dohyeon-kr.github.io/free-rider/${page}`,
  };
}
const APP_REFERENCE_START = "<!-- free-rider-app-reference:start -->";
const APP_REFERENCE_END = "<!-- free-rider-app-reference:end -->";

function extractScriptReference(markdown = "") {
  const source = String(markdown);
  const start = source.indexOf(APP_REFERENCE_START);
  const end = source.indexOf(APP_REFERENCE_END);
  if (start < 0 || end < 0 || end <= start)
    throw Error(tr("문서에서 앱용 Script API 레퍼런스를 찾지 못했습니다."));

  let block = source
    .slice(start + APP_REFERENCE_START.length, end)
    .trim();
  const fenced = block.match(/^```(?:text|txt)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced) block = fenced[1].trim();
  if (!block) throw Error(tr("Script API 레퍼런스가 비어 있습니다."));
  return block;
}

async function loadScriptReference(fetcher) {
  if (typeof fetcher !== "function") throw Error(tr("문서 fetcher가 필요합니다."));
  const { source, page } = scriptReference();
  const response = await fetcher(source, {
    method: "GET",
    headers: {
      accept: "text/markdown, text/plain;q=0.9, */*;q=0.1",
    },
  });
  if (!response?.ok)
    throw Error(
      tr`Script API 문서를 불러오지 못했습니다. (${response?.status || "network"})`,
    );
  return {
    text: extractScriptReference(await response.text()),
    sourceUrl: source,
    referenceUrl: page,
  };
}

module.exports = {
  scriptReference,
  APP_REFERENCE_START,
  APP_REFERENCE_END,
  extractScriptReference,
  loadScriptReference,
};
