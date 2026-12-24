// How a Ride goes on and what counts as a failed step. The app, MCP and the
// command line all ask here, so that they never disagree about a result.

export const stepFailed = (result) =>
  !result || !!result.scriptError || !result.status || result.status >= 400;

// send(step) returns the result, also of a request that did not get through.
// stopped() is asked before each step: true when somebody ended the Ride.
export async function rideSteps(steps, { send, stopOnFailure = true, stopped = () => false, onStep = () => {} }) {
  for (const step of steps) {
    if (stopped()) return;
    const result = await send(step), failed = stepFailed(result);
    onStep(step, result, failed);
    if (failed && stopOnFailure) return;
  }
}
