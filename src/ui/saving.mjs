// One save at a time, and nothing changes while it is written: what is changed then
// would be missing from the file but count as saved.
let holds = 0, queue = Promise.resolve(), waiting = [], setHeld = () => {};

export const isHeld = () => holds > 0;

// `show` makes the page refuse clicks and typing, and gives them back.
export function onHold(show) { setHeld = show; }

// Keeps the page still while `run` works, however many of these overlap.
export async function hold(run) {
  if (!holds++) setHeld(true);
  try {
    return await run();
  } catch (error) {
    waiting = []; // They were meant for what comes after a save that worked.
    throw error;
  } finally {
    if (!--holds) {
      setHeld(false);
      // After whoever waited for `run` has drawn the page again.
      setTimeout(runWaiting);
    }
  }
}
function runWaiting() {
  while (waiting.length && !holds) waiting.shift()();
}

// Runs now, or once the page may change again.
export function whenFree(run) {
  if (holds || waiting.length) waiting.push(run);
  else run();
}

// Saves, and taking over what an AI tool saved, wait for each other, so each one starts
// from what the one before left.
export function takeTurn(run) {
  const task = queue.then(run);
  queue = task.catch(() => {});
  return task;
}
export const saveInTurn = (run) => hold(() => takeTurn(run));

// "Save all" of app.js, for the other modules. Fails when it could not save.
let saver = null;
export function setSaver(save) { saver = save; }
export const saveAll = () => saver();
