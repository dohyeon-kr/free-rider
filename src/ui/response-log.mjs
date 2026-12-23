import { hashText } from "./text-hash.mjs";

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

// What was sent, as far as it can change the answer: to tell whether two responses
// belong to the same request, and whether it was edited since. Not what it is called.
export function requestPrint(request, col) {
  const { name, description, manual, baseline, responses, openapi, ...sent } = request;
  const { vars, headers, authConfig, folders, interceptors } = col;
  return hashText(JSON.stringify([sent, vars, headers, authConfig, folders, interceptors]));
}
export const environmentPrint = ({ values, disabled = [] }) => hashText(JSON.stringify([values, [...disabled].sort()]));
