// The responses of this session, newest first, for History and Compare.
const LIMIT = 100;
// Text kept for comparing. The newest two always stay, so "send again and
// compare" works for the largest responses too.
const MOST_TEXT = 60_000_000;

let nextKey = 1;
export function addResponse(entries, entry, { limit = LIMIT, most = MOST_TEXT } = {}) {
  const next = [{ key: "s" + nextKey++, ...entry }, ...entries].slice(0, limit);
  let text = 0;
  return next.map((item, at) => {
    text += item.response?.body?.length || 0;
    return at > 1 && text > most && item.response ? { ...item, response: null } : item;
  });
}

// Requests that only read. Anything else may change data on the server.
export const onlyReads = (method) => ["GET", "HEAD", "OPTIONS", "QUERY"].includes(String(method || "").trim().toUpperCase());
