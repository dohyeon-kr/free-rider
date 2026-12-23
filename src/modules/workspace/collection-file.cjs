const { tr } = require("../../i18n.mjs");

const CURRENT_VERSION = 3; // Written by ui/model.js.

function parseCollectionFile(text) {
  let value;
  try {
    value = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch {
    throw Error(tr("파일을 읽을 수 없습니다. JSON 형식이 올바른지 확인하세요."));
  }
  if (value?.openapi || value?.swagger)
    throw Error(tr("OpenAPI 명세 파일입니다. 새 컬렉션 → OpenAPI로 시작하기에서 가져오세요."));
  if (Number.isInteger(value?.version) && value.version > CURRENT_VERSION && Array.isArray(value.requests))
    throw Error(tr("더 새로운 Free Rider에서 만든 컬렉션입니다. 앱을 업데이트한 뒤 다시 가져오세요."));
  const valid =
    [1, 2, CURRENT_VERSION].includes(value?.version) &&
    Array.isArray(value.requests) &&
    Array.isArray(value.environments) &&
    value.environments.length > 0 &&
    value.environments.every(
      (e) => e?.id && e.values && typeof e.values === "object" && !Array.isArray(e.values),
    ) &&
    // A request that was saved before its URL was typed is still a valid request.
    value.requests.every(
      (r) => r?.id && (r.method || ["sse", "websocket"].includes(r.type)) && typeof r.url === "string",
    );
  if (!valid) throw Error(tr("Free Rider 컬렉션 파일이 아닙니다. Export한 .json 파일을 선택하세요."));
  return value;
}
module.exports = { parseCollectionFile };
