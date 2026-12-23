// Runs only for pause-smoke.cjs, in a thread of the window's own process. While the window
// is late this thread is busy as well, and notes how much of a known piece of work it gets done.
let size = 100_000, unit = Infinity, heard = 0, looking = null;
const kept = new Int32Array(1), work = [], again = new MessageChannel();
const now = () => performance.timeOrigin + performance.now();
function once() {
  const from = performance.now();
  let sum = 0;
  for (let at = 0; at < size; at++) sum = (Math.imul(sum, 31) + at) | 0;
  kept[0] = sum; // Otherwise the loop has no use and is left out.
  return performance.now() - from;
}
// A piece takes about 1.5 ms when nothing is in the way: short enough that some are not
// interrupted, also on a busy computer. `unit` is the fastest one so far. The loop gets much
// faster after its first runs, so the size is settled when it is not cold.
function measure() {
  for (const end = performance.now() + 100; performance.now() < end;) once();
  for (;;) {
    unit = Infinity;
    for (let count = 0; count < 60; count++) unit = Math.min(unit, once());
    if (unit >= 1.5) return;
    size = Math.ceil(size * Math.min(8, 1.8 / Math.max(unit, 0.2)));
  }
}
const late = () => now() - heard > 60;
function look() {
  if (!late()) return;
  clearInterval(looking);
  again.port2.postMessage(0);
}
again.port1.onmessage = () => {
  const from = now();
  for (let count = 0; count < 4; count++) unit = Math.min(unit, once());
  work.push([from, now(), 4]);
  if (late()) again.port2.postMessage(0); // In between, a message from the window can come in.
  else looking = setInterval(look, 20);
};
onmessage = ({ data }) => {
  if (data === "result") return postMessage({ unit, size, work });
  heard = data;
  if (looking === null) { measure(); heard = now(); looking = setInterval(look, 20); postMessage({ unit, size }); }
};
