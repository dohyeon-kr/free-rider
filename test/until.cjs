// Waits for something a test needs, and says what was missing instead of waiting forever.
async function until(check, what, ms = 60_000) {
  const end = Date.now() + ms;
  while (!await check()) {
    if (Date.now() > end) throw Error(`never happened within ${ms / 1000} s: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
module.exports = { until };
