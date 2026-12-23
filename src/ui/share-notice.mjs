import { directSecrets } from "../modules/workspace/share.mjs";
import { el } from "./dom.js";
import { tr } from "../i18n.mjs";

const LISTED = 6;

// Shown before a collection leaves this computer. `options()` is what the main
// process needs to know: whether the user chose to include the found values.
export function shareNotice(collection) {
  const found = directSecrets(collection);
  let includeSecrets = false;
  const element = el("div", { class: "share-notice" },
    el("p", { class: "hint", text: tr("환경변수는 이름만 넣고 값은 뺍니다. URL·Body·Interceptor·Mock 본문에 직접 쓴 값은 그대로 들어가니 비밀값은 {{변수}}로 바꿔 주세요.") }),
  );
  if (found.length)
    element.append(
      el("p", { class: "share-secrets", role: "alert", text: tr`직접 입력한 비밀값 ${found.length}개는 비우고 공유합니다. 이 앱에 저장된 값은 그대로입니다.` }),
      el("ul", { class: "share-secret-list" },
        found.slice(0, LISTED).map((text) => el("li", { text })),
        found.length > LISTED ? el("li", { text: tr`그 밖에 ${found.length - LISTED}개` }) : null,
      ),
      el("label", {},
        el("input", { type: "checkbox", id: "shareIncludeSecrets", onChange: (e) => { includeSecrets = e.target.checked; } }),
        " " + tr("비밀값도 그대로 넣기"),
      ),
    );
  return { element, options: () => ({ includeSecrets }) };
}
