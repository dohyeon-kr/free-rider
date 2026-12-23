import { tr } from "../i18n.mjs";
import { mergeObject } from "./merge-saved.mjs";

let liveState = null;

export function trackWorkspaceState(state) {
  liveState = state;
  return state;
}

export function getWorkspaceState() {
  if (!liveState) throw new Error(tr("워크스페이스 상태가 아직 준비되지 않았습니다."));
  return liveState;
}

export async function commitWorkspaceMutation(mutator, persist) {
  const state = getWorkspaceState();
  const previous = structuredClone(state);
  let changed = previous;
  try {
    mutator(state);
    changed = structuredClone(state);
    await persist();
    return state;
  } catch (error) {
    // Only what the mutation changed. An AI tool may have saved something meanwhile.
    mergeObject(state, changed, previous);
    throw error;
  }
}
