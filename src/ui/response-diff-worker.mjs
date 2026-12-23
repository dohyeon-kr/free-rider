import { ResponseDiff } from "./response-diff.mjs";

let diff = null;
self.onmessage = ({ data: { id, call, args } }) => {
  try {
    if (call === "compare") diff = new ResponseDiff(...args);
    self.postMessage({ id, value: call === "compare" ? diff.summary : diff[call](...args) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
