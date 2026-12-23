// What a run of concurrent requests may be asked to do. The page, main and MCP all read it here.
import { tr } from "../../i18n.mjs";

export const MOST_AT_ONCE = 100, MOST_REQUESTS = 1000;
// "race": everything at one moment. "steady": `concurrency` in flight until `total` are sent.
export const MODES = ["race", "steady"];
export const DEFAULTS = Object.freeze({ mode: "race", concurrency: 10, total: 100, expect: null });
// Every request gets its own number under this name. A request sent alone is number 1.
export const INDEX = "$index";

export const EXPECT_OPS = ["exactly", "atMost", "atLeast"];
// "distinct": how many different bodies the 2xx answers had, compared as they are.
export const EXPECT_TARGETS = ["2xx", "distinct", "4xx", "5xx"];

const whole = (value) => (typeof value === "number" || /^\d+$/.test(String(value ?? "").trim())) && Number.isInteger(Number(value)) ? Number(value) : NaN;

export function readExpect(expect) {
  if (!expect) return null;
  const target = String(expect.target ?? "2xx").trim(), op = expect.op ?? "exactly", count = whole(expect.count);
  if (!EXPECT_TARGETS.includes(target) && !/^[1-5]\d\d$/.test(target)) throw Error(tr("통과 조건의 상태 코드는 100부터 599까지예요."));
  if (!EXPECT_OPS.includes(op)) throw Error("expect.op must be exactly, atMost or atLeast.");
  if (!(count >= 0 && count <= MOST_REQUESTS)) throw Error(tr`통과 조건의 개수는 0부터 ${MOST_REQUESTS}까지예요.`);
  return { target, op, count };
}

export function readOptions({ mode = DEFAULTS.mode, concurrency = DEFAULTS.concurrency, total, expect = null } = {}) {
  if (!MODES.includes(mode)) throw Error("mode must be race or steady.");
  const atOnce = whole(concurrency);
  if (!(atOnce >= 1 && atOnce <= MOST_AT_ONCE)) throw Error(tr`동시에 보내는 개수는 1부터 ${MOST_AT_ONCE}까지예요.`);
  const all = mode === "race" ? atOnce : whole(total ?? DEFAULTS.total);
  if (!(all >= 1 && all <= MOST_REQUESTS)) throw Error(tr`모두 보내는 개수는 1부터 ${MOST_REQUESTS}까지예요.`);
  return { mode, concurrency: Math.min(atOnce, all), total: all, expect: readExpect(expect) };
}

// The values only one request of the run gets. A short list starts over.
export const valuesFor = (index, rows = []) => ({ [INDEX]: String(index + 1), ...(rows.length ? rows[index % rows.length] : {}) });

// This computer, by the name in the address. Anything else is somebody's server.
export function isLocal(address) {
  let name;
  try { name = new URL(address).hostname; } catch { return false; }
  return /^(?:localhost|.+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\])$/i.test(name);
}
