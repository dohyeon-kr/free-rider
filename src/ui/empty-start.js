import { el, icon } from "./dom.js";
import { tr } from "../i18n.mjs";

const choice = (name, title, text, run, lead = false) =>
  el("button", { type: "button", class: "choice" + (lead ? " lead" : ""), onClick: run },
    icon(name),
    el("span", {}, el("strong", { text: title }), el("small", { text })),
  );

// Shown when the workspace has no collection yet.
export function emptyStart({ blank, openapi, file }) {
  return el("div", { class: "empty-start" },
    el("h1", { text: tr("첫 컬렉션을 만들어요") }),
    el("p", { text: tr("컬렉션은 API 하나의 요청과 환경변수를 모아 두는 곳이에요.") }),
    el("div", { class: "choices" },
      choice("plus", tr("빈 컬렉션 만들기"), tr("이름만 정하고 요청을 하나씩 추가해요."), blank, true),
      choice("braces", tr("OpenAPI 명세 가져오기"), tr("파일이나 URL에서 요청을 한 번에 만들어요."), openapi),
      choice("file-down", tr("컬렉션 파일 열기"), tr("내보낸 컬렉션 파일을 이어서 써요."), file),
    ),
  );
}
