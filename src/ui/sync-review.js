import {el,button} from "./dom.js";
import { tr } from "../i18n.mjs";
export function reviewView(review,onApply) {
  const root=el("section",{class:"sync-review"});
  // Kept with the review: drawing it again, in either language, must not undo what was picked.
  const selected=review.selected??=new Set(review.changes.filter(c=>c.type!=="removed").map(c=>c.id));
  const choices=review.choices??={};
  const apply=button(tr("선택 반영"),()=>onApply([...selected],choices),{class:"primary",id:"applySyncSelection"});
  const summary=el("p",{class:"hint","aria-live":"polite"});
  function update() {
    const blocked=review.changes.some(c=>selected.has(c.id)&&c.fields.some(f=>f.conflict&&!choices[JSON.stringify([c.id,f.key])]));
    apply.disabled=!selected.size||blocked;
    summary.textContent=tr`${selected.size}개 선택`+(blocked?" · "+tr("충돌 처리 방식을 선택하세요."):"");
  }
  root.append(el("h2",{text:tr("명세 변경 검토")}));
  if(review.breakingCount) root.append(el("div",{class:"sync-row"},el("div",{},
    el("strong",{class:"danger",text:tr`Breaking Change ${review.breakingCount}개 감지`}),
    el("p",{class:"hint",text:tr("호환성을 깨뜨릴 수 있는 변경입니다. 이유를 확인한 뒤 필요한 항목만 반영하세요.")}))));
  if(!review.changes.length) root.append(el("p",{text:tr("명세 변경이 없습니다.")}));
  for(const change of review.changes) {
    const conflicts=change.fields.filter(f=>f.conflict), breaking=change.breakingReasons || [];
    const check=el("input",{type:"checkbox",checked:selected.has(change.id),"aria-label":tr`${change.id} 반영`,
      onChange:e=>{e.target.checked?selected.add(change.id):selected.delete(change.id);update();}});
    const details=el("details",{class:"sync-change"});
    const breakingBadge=el("span",{class:"sync-conflict",text:breaking.length?"BREAKING "+breaking.length:""});
    const conflictLabel=()=>{
      const pending=conflicts.filter(f=>!choices[JSON.stringify([change.id,f.key])]).length;
      return pending?tr`충돌 ${pending}개`:conflicts.length?tr("해결됨"):"";
    };
    const badge=el("span",{class:"sync-conflict",text:conflictLabel()});
    details.append(el("summary",{},({added:tr`${change.id} · 추가`,updated:tr`${change.id} · 수정`,removed:tr`${change.id} · 삭제`}[change.type]),breakingBadge,badge));
    if(breaking.length) details.append(el("div",{class:"sync-field"},
      el("strong",{class:"danger",text:tr("호환성 영향")}),
      el("ul",{},...breaking.map(reason=>el("li",{text:reason.message})))));
    for(const field of change.fields) {
      const block=el("div",{class:"sync-field"},el("strong",{text:field.key}));
      const pretty=v=>v===undefined?tr("(없음)"):typeof v==="string"?v:JSON.stringify(v,null,2);
      block.append(el("div",{class:"sync-values"},...[
        [tr("이전 명세"),field.before],[tr("현재 요청"),field.local],[tr("새 명세"),field.incoming]
      ].map(([title,value])=>el("div",{},el("small",{text:title}),el("pre",{text:pretty(value)})))));
      if(field.conflict) {
        const picker=el("select",{"aria-label":tr`${field.key} 충돌 해결`,onChange:e=>{
          const key=JSON.stringify([change.id,field.key]);choices[key]=e.target.value;
          badge.textContent=conflictLabel();update();
        }},el("option",{value:"",text:tr("처리 방식 선택")}),el("option",{value:"local",text:tr("현재 값 유지")}),el("option",{value:"incoming",text:tr("명세 값 반영")}));
        picker.value=choices[JSON.stringify([change.id,field.key])]||"";
        block.append(picker);
      }
      details.append(block);
    }
    if(change.type!=="updated") details.append(el("pre",{text:JSON.stringify(change.incoming||change.local,null,2)}));
    root.append(el("div",{class:"sync-row"},check,details));
  }
  root.append(summary,apply);update();return root;
}
