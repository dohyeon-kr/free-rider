import { tr } from "../i18n.mjs";

const api = window.client;
const button = document.getElementById("updateButton");
const version = document.getElementById("appVersion");
let current = null;

function disabledLabel(reason) {
  return {
    development: tr("개발 빌드"),
    "unsupported-platform": tr("업데이트 미지원"),
    "unsupported-architecture": tr("업데이트 미지원"),
    "developer-id-required": tr("자동 업데이트 · 서명 필요"),
    initializing: tr("업데이트 준비 중"),
  }[reason] || tr("자동 업데이트 꺼짐");
}

function render(state) {
  current = state;
  if (version && state?.currentVersion) version.textContent = `v${state.currentVersion}`;
  if (!button || !state) return;

  button.dataset.state = state.state;
  button.disabled = false;
  button.title = state.error || "";

  if (!state.enabled) {
    button.textContent = disabledLabel(state.reason);
    button.disabled = true;
    if (state.reason === "development") button.hidden = true;
    return;
  }

  button.hidden = false;
  if (state.state === "checking") {
    button.textContent = tr("업데이트 확인 중…");
    button.disabled = true;
  } else if (state.state === "downloading") {
    button.textContent = tr`${state.availableVersion || tr("새 버전")} 다운로드 중…`;
    button.disabled = true;
  } else if (state.state === "ready") {
    button.textContent = tr`${state.availableVersion || tr("새 버전")} 설치 및 재시작`;
  } else if (state.state === "installing") {
    button.textContent = tr("업데이트 설치 중…");
    button.disabled = true;
  } else if (state.state === "up-to-date") {
    button.textContent = tr("최신 버전");
  } else if (state.state === "error") {
    button.textContent = tr("업데이트 다시 확인");
  } else {
    button.textContent = tr("업데이트 확인");
  }
}

button?.addEventListener("click", async () => {
  try {
    if (current?.state === "ready") await api["update-install"]();
    else render(await api["update-check"]());
  } catch (error) {
    const status = document.getElementById("status");
    if (status) status.textContent = error.message;
  }
});

window.addEventListener?.("free-rider:language", () => { if (current) render(current); });

// A delayed initial IPC snapshot must not overwrite a newer updater event.
let updateEvents = 0;
api.onUpdateStatus?.((state) => {
  updateEvents++;
  render(state);
});
const eventsBeforeSnapshot = updateEvents;
api["update-state"]().then((state) => {
  if (updateEvents === eventsBeforeSnapshot) render(state);
}).catch(() => {});
