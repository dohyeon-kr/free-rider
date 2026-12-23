import { $, el, field, input } from "./dom.js";
import { shareNotice } from "./share-notice.mjs";
import { tr } from "../i18n.mjs";

// A new timestamp, or choosing to keep every local value in a conflict, is not
// an applied OpenAPI change. Preview/failure paths never call the offer.
export function hasSyncChanges(before, after) {
  return before.title !== after.title ||
    JSON.stringify(before.requests) !== JSON.stringify(after.requests);
}

export function offerSyncCommit({ collection, repository, counts = {}, api, modal, onCommitted, status }) {
  const dialog = $("dialog");
  if (!repository?.root || dialog.open) return false;
  const snapshot = structuredClone(collection);
  const expected = { root: repository.root, branch: repository.branch || "" };
  const added = counts.added || 0, updated = counts.updated || 0, removed = counts.removed || 0;
  let message = `Sync OpenAPI: +${added} ~${updated} -${removed}`;
  const notice = shareNotice(snapshot);
  let busy = false, finished = false, restoreControls = () => {};
  const error = el("p", { id: "syncCommitError", class: "error", role: "alert", "aria-live": "polite" });
  const messageInput = input(message, value => { message = value; error.textContent = ""; }, {
    id: "syncCommitMessage", required: true, autocomplete: "off", spellcheck: false,
  });
  function setBusy(value) {
    busy = value;
    if (value) {
      const controls = [...dialog.querySelectorAll("button, input")];
      const states = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      restoreControls = () => controls.forEach((control, i) => { control.disabled = states[i]; });
    } else restoreControls();
  }
  modal(tr("동기화 결과를 커밋할까요?"), el("div", { class: "git-create-form", "data-view": "sync-commit" },
    el("p", { text: tr`${snapshot.title}의 동기화 변경이 반영되었습니다.` }),
    el("p", { id: "syncCommitSummary", text: tr`${added} 추가 · ${updated} 수정 · ${removed} 삭제` }),
    el("div", { class: "git-create-path" },
      el("span", { text: tr("커밋 대상 저장소 / 브랜치") }),
      el("code", { id: "syncCommitRepository", text: `${expected.root} / ${expected.branch || "detached HEAD"}` })),
    field(tr("커밋 메시지"), messageInput),
    el("p", { class: "hint", text: tr("저장된 컬렉션 전체를 open-api.collection.json에 기록합니다. 이전에 커밋하지 않은 컬렉션 변경도 포함되며, 다른 파일은 커밋하지 않습니다.") }),
    notice.element,
    el("p", { class: "hint", text: tr("건너뛰어도 동기화 결과는 유지됩니다. 원격 저장소로 Push하지 않습니다.") }),
    error,
  ), async () => {
    if (busy) return false;
    if (!message.trim()) {
      error.textContent = tr("커밋 메시지를 입력하세요."); messageInput.focus(); return false;
    }
    error.textContent = "";
    setBusy(true);
    try {
      const result = await api["git-sync-commit"](snapshot, message.trim(), expected, notice.options());
      finished = true;
      onCommitted(result.info);
      status(result.committed ? tr("동기화 결과를 Git에 커밋했습니다.") : tr("동기화 결과를 저장했습니다. Git에 커밋할 변경이 없습니다."));
      return true;
    } catch (e) {
      error.textContent = tr`동기화는 이미 반영되었습니다. Git 커밋에 실패했습니다: ${e.message}`;
      status(tr("동기화는 반영되었지만 Git 커밋에 실패했습니다."));
      return false;
    } finally { setBusy(false); }
  }, tr("저장 후 커밋")); // Deliberately not an implicit Enter-to-confirm action.
  const cancel = $("dialogCancel");
  const previousLabel = cancel.textContent;
  cancel.textContent = tr("건너뛰기");
  const lifecycle = new AbortController();
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); }, { signal: lifecycle.signal });
  dialog.addEventListener("close", () => {
    lifecycle.abort();
    cancel.textContent = previousLabel;
    if (!finished) status(tr("Git 커밋을 건너뛰었습니다. 동기화 결과는 유지됩니다."));
  }, { once: true });
  return true;
}
