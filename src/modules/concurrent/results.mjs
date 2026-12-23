// What a run says, worked out from its rows. No page and no connection in here.
//
// A row: { index, state, status, sentAt, elapsed, bytes, exact, loose, error, scriptError }
// state: "waiting" | "sent" | "done" | "lost" (sent, but no answer) | "failed" (could not be sent) | "unsent" (stopped before)
// exact, loose: the number of the answer's group. Loose leaves out times and ids.

export const isSuccess = ({ status }) => status >= 200 && status < 300;

export function percentile(sorted, part) {
  return sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] : null;
}
function median(sorted) {
  if (!sorted.length) return null;
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

const mostFirst = (a, b) => b.count - a.count || a.first - b.first;
function groupsOf(rows, by) {
  const groups = new Map();
  for (const row of rows) {
    const key = by(row), group = groups.get(key);
    if (group) { group.count++; group.rows.push(row.index); }
    else groups.set(key, { key, status: row.status, count: 1, first: row.index, rows: [row.index], sample: row.exact });
  }
  return [...groups.values()].sort(mostFirst);
}

export function summarize(rows, { loose = true, expect = null, over = true } = {}) {
  const answered = rows.filter(({ state }) => state === "done"), lost = rows.filter(({ state }) => state === "lost");
  const sent = rows.filter(({ sentAt }) => sentAt !== null && sentAt !== undefined);
  const times = answered.map(({ elapsed }) => elapsed).sort((a, b) => a - b);
  const slowest = answered.reduce((most, row) => !most || row.elapsed > most.elapsed ? row : most, null);
  const starts = sent.map(({ sentAt }) => sentAt), first = starts.length ? Math.min(...starts) : 0;
  const lastEnd = answered.reduce((most, row) => Math.max(most, row.sentAt + row.elapsed), first);
  return {
    total: rows.length,
    sent: sent.length,
    unsent: rows.filter(({ state }) => state === "unsent").length,
    answered: answered.length,
    lost: lost.length,
    failed: rows.filter(({ state }) => state === "failed").length,
    scriptErrors: rows.filter(({ scriptError }) => scriptError).length,
    statuses: groupsOf(answered, ({ status }) => status).map(({ key, count }) => ({ status: key, count })),
    bodies: groupsOf(answered, (row) => `${row.status}:${loose ? row.loose : row.exact}`),
    median: median(times),
    p95: percentile(times, 0.95),
    slowest: slowest && { index: slowest.index, elapsed: slowest.elapsed },
    spread: starts.length ? Math.max(...starts) - first : null,
    took: starts.length ? lastEnd - first : null,
    verdict: over ? judge(rows, expect) : null,
  };
}

const wanted = (target) => (row) => target === "2xx" || target === "distinct" ? isSuccess(row)
  : /^[45]xx$/.test(target) ? String(row.status)[0] === target[0] : String(row.status) === target;

// { result: "pass" | "fail" | "unknown", count, unknown }. A request without an answer may
// have been handled all the same, and one that never left might have changed the count.
export function judge(rows, expect) {
  if (!expect) return null;
  const matching = rows.filter((row) => row.state === "done" && wanted(expect.target)(row));
  const count = expect.target === "distinct" ? new Set(matching.map(({ exact }) => exact)).size : matching.length;
  const unknown = rows.filter(({ state }) => state !== "done").length;
  const least = count, most = count + unknown;
  const holds = { exactly: (n) => n === expect.count, atMost: (n) => n <= expect.count, atLeast: (n) => n >= expect.count }[expect.op];
  const can = expect.op === "exactly" ? least <= expect.count && expect.count <= most : holds(least) || holds(most);
  const must = holds(least) && holds(most);
  return { result: must ? "pass" : can ? "unknown" : "fail", count, unknown };
}
