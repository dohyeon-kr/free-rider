// Low-level fetch failures arrive as "net::ERR_…" or "fetch failed". Say what
// happened and what to check, and keep the code for searching.
const { tr } = require("../../i18n.mjs");

const cancelled = () => tr("요청을 취소했습니다.");
const TIMEOUT_MS = 30000;

// The command line sends with Node, which has its own names for the same things.
const NODE_CODES = {
  ECONNREFUSED: "ERR_CONNECTION_REFUSED",
  ECONNRESET: "ERR_CONNECTION_RESET",
  UND_ERR_SOCKET: "ERR_CONNECTION_CLOSED",
  ENOTFOUND: "ERR_NAME_NOT_RESOLVED",
  EAI_AGAIN: "ERR_NAME_NOT_RESOLVED",
  ETIMEDOUT: "ERR_CONNECTION_TIMED_OUT",
  UND_ERR_CONNECT_TIMEOUT: "ERR_CONNECTION_TIMED_OUT",
  DEPTH_ZERO_SELF_SIGNED_CERT: "ERR_CERT_AUTHORITY_INVALID",
  SELF_SIGNED_CERT_IN_CHAIN: "ERR_CERT_AUTHORITY_INVALID",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "ERR_CERT_AUTHORITY_INVALID",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "ERR_CERT_AUTHORITY_INVALID",
  CERT_HAS_EXPIRED: "ERR_CERT_DATE_INVALID",
  ERR_TLS_CERT_ALTNAME_INVALID: "ERR_CERT_COMMON_NAME_INVALID",
  ERR_SSL_WRONG_VERSION_NUMBER: "ERR_SSL_PROTOCOL_ERROR",
};
const nodeCode = (cause) => NODE_CODES[cause?.code] || (cause?.message === "bad port" ? "ERR_UNSAFE_PORT" : "");

// Only the host: the rest of the URL can hold keys.
function host(url) {
  try { return new URL(url).host; } catch { return tr("서버"); }
}

function explain(code, url) {
  const name = host(url);
  if (code === "ERR_CONNECTION_REFUSED")
    return tr`${name}에 연결할 수 없습니다. 서버가 켜져 있는지, 포트가 맞는지 확인하세요.`;
  if (code === "ERR_NAME_NOT_RESOLVED")
    return tr`${name} 주소를 찾을 수 없습니다. 주소의 철자와 네트워크 연결을 확인하세요.`;
  if (code === "ERR_INTERNET_DISCONNECTED")
    return tr("인터넷에 연결되어 있지 않습니다.");
  if (/^ERR_(CONNECTION_)?TIMED_OUT$/.test(code))
    return tr`${name}에서 응답이 없습니다. 주소와 방화벽을 확인하세요.`;
  if (/^ERR_CONNECTION_(RESET|CLOSED|ABORTED)$/.test(code) || code === "ERR_EMPTY_RESPONSE")
    return tr`${name}에서 응답하지 않고 연결을 끊었습니다.`;
  if (code.startsWith("ERR_CERT_"))
    return tr`${name}의 HTTPS 인증서를 신뢰할 수 없습니다. 인증서가 유효한지 확인하세요.`;
  if (code.startsWith("ERR_SSL_"))
    return tr`${name}에 HTTPS로 연결하지 못했습니다. 서버가 HTTPS를 쓰지 않는다면 주소를 http://로 바꾸세요.`;
  if (code === "ERR_UNSAFE_PORT")
    return tr`${name}의 포트는 보안상 사용할 수 없습니다. 다른 포트를 쓰세요.`;
  return tr("요청을 보내지 못했습니다.");
}

function requestError(error, { url = "", signal } = {}) {
  if (signal?.aborted) return Error(cancelled(), { cause: error });
  const message = String(error?.message || error);
  if (error?.name === "TimeoutError")
    return Error(tr`${TIMEOUT_MS / 1000}초 안에 응답이 끝나지 않아 중단했습니다.`, { cause: error });
  const detail = `${message} ${error?.cause?.message || ""}`;
  if (/redirect/i.test(detail))
    return Error(
      tr("서버가 다른 주소로 리다이렉트했습니다. 인증 정보가 다른 곳으로 새지 않도록 자동으로 따라가지 않습니다. 최종 주소로 직접 요청하세요."),
      { cause: error },
    );
  if (/ByteString|invalid header (name|value)/i.test(detail))
    return Error(tr("헤더 이름이나 값에 보낼 수 없는 문자가 있습니다. 영문·숫자·기호만 쓰거나 값을 인코딩하세요."), { cause: error });
  const code = /net::(ERR_\w+)/.exec(message)?.[1] || nodeCode(error?.cause);
  if (code) return Error(`${explain(code, url)} (${code})`, { cause: error });
  // Node says only this much itself. What happened is in the cause.
  if (message === "fetch failed") {
    const cause = error.cause?.message || error.cause?.code;
    return Error(tr("요청을 보내지 못했습니다.") + (cause ? ` (${cause})` : ""), { cause: error });
  }
  return error;
}

module.exports = { requestError, cancelled, TIMEOUT_MS };
