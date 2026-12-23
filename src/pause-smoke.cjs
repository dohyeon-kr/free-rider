// Runs only from smoke.cjs: how long the window stood still, apart from a slow computer.
//
// A window that does not move for two seconds may be stuck, or the computer may have had no
// time for it: CI runners stop or share their processors now and then. Two things tell them
// apart, and the larger one counts as the window's own:
// - What the window's thread worked, in processor time. Time it only waited for a processor is
//   not in there. A virtual machine may count what its host took away, so it counts for less
//   when the thread next to it (pause-smoke-worker.js) was more than twice as slow as it can
//   be. Up to that it is usual: two threads may share one core.
// - What that thread got done meanwhile. It works as fast as it can while the window is late,
//   so when the window waits for something without working, the whole pause counts. When the
//   computer has no time, that thread gets nothing done either.
const MOST = 1500, UNSEEN = 120; // Before the thread notices, and between its pieces of work.

// gaps: [from, to]. work: [from, to, pieces]. unit: how long a piece takes when nothing is in the way.
// samples: { asked, got, thread, others }: the processor time of the window's thread and of
// the rest of its process, read between two moments.
function pauses({ gaps, work, unit, samples }) {
  return gaps.map(([from, to]) => {
    const whole = to - from;
    let seen = 0, given = 0;
    for (const [start, end, pieces] of work) {
      const inside = Math.min(end, to) - Math.max(start, from);
      if (inside <= 0) continue;
      seen += inside;
      given += Math.min(inside, unit * pieces * inside / (end - start));
    }
    const before = samples.findLast(({ got }) => got <= from) || samples[0], after = samples.find(({ asked }) => asked >= to) || samples.at(-1);
    const others = after.others - before.others, speed = others > unit ? Math.min(1, 2 * given / others) : 1;
    const worked = (after.thread - before.thread) * speed;
    return { whole, own: Math.min(whole, Math.max(worked, given + Math.min(UNSEEN, whole - seen))) };
  });
}

// Returns what ends the watching: { own, whole }, the longest pause that is the window's own,
// and the longest one that somebody would have seen.
async function watchWindow(win) {
  const js = (code) => win.webContents.executeJavaScript(code), { debugger: inspector } = win.webContents;
  const now = () => performance.timeOrigin + performance.now(), samples = [];
  const sample = async () => {
    const asked = now(), { metrics } = await inspector.sendCommand("Performance.getMetrics");
    const read = (wanted) => metrics.find(({ name }) => name === wanted).value * 1000, thread = read("ThreadTime");
    samples.push({ asked, got: now(), thread, others: read("ProcessTime") - thread });
  };
  inspector.attach();
  await inspector.sendCommand("Performance.enable");
  await js(`new Promise((resolve, reject) => {
    const now = () => performance.timeOrigin + performance.now(), worker = new Worker("pause-smoke-worker.js");
    const watch = window.pauseWatch = { worker, gaps: [] };
    worker.onerror = () => reject(Error("the thread next to the window did not start"));
    worker.onmessage = ({ data }) => {
      Object.assign(watch, data);
      let last = now();
      watch.timer = setInterval(() => {
        const at = now();
        if (at - last > 50) watch.gaps.push([last, at]);
        last = at;
        worker.postMessage(at);
      }, 10);
      resolve();
    };
    worker.postMessage(now());
  })`);
  let watching = true;
  const sampling = (async () => { while (watching) { await sample(); await new Promise((resolve) => setTimeout(resolve, 50)); } })();
  return async () => {
    const seen = await js(`new Promise((resolve) => setTimeout(() => {
      const { worker, gaps, timer } = window.pauseWatch;
      clearInterval(timer);
      worker.onmessage = ({ data }) => { worker.terminate(); resolve({ ...data, gaps }); };
      worker.postMessage("result");
      delete window.pauseWatch;
    }, 30))`);
    watching = false;
    await sampling;
    await sample();
    inspector.detach();
    const all = pauses({ ...seen, samples }), most = (name) => Math.round(Math.max(0, ...all.map((one) => one[name])));
    return { own: most("own"), whole: most("whole") };
  };
}

// Holds the window up on purpose with `ms` of work, and says what the watching made of it.
async function holdUp(win, ms) {
  const stop = await watchWindow(win);
  await win.webContents.executeJavaScript(`{
    const { unit, size } = window.pauseWatch;
    let sum = 0;
    for (let count = Math.ceil(${ms} / unit); count > 0; count--) for (let at = 0; at < size; at++) sum = (Math.imul(sum, 31) + at) | 0;
    window.heldUp = sum;
  }`);
  return stop();
}

// The check on the check: a window that is really stuck is found, on a slow computer as well.
async function run({ win }) {
  const { own, whole } = await holdUp(win, 2500);
  console.log(`[smoke] a window held up by 2500 ms of work stood still for ${own} ms of its own, ${whole} ms in all`);
  if (own < MOST) throw Error("a window that stands still is not noticed");
}

module.exports = { MOST, holdUp, pauses, run, watchWindow };
