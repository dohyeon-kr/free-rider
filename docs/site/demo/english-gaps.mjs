/**
 * English for the labels the app does not translate yet on the review, Git and Ride screens.
 * The wording is the app's own (its English setting). Once the app covers them,
 * nothing here matches and the file can go.
 */
const LABELS = {
  'MCP 꺼짐': 'MCP off', '업데이트 확인': 'Check for updates', '로컬 MCP 서버 켜기': 'Turn on local MCP server', '공지 목록': 'News list',
  '명세 변경 검토': 'Review specification changes', '변경 검토 후 반영할 엔드포인트를 선택하세요.': 'Review the changes, then choose the endpoints to apply.',
  '호환성을 깨뜨릴 수 있는 변경입니다. 이유를 확인한 뒤 필요한 항목만 반영하세요.': 'These changes may break compatibility. Check the reasons, then apply only what you need.',
  '호환성 영향': 'Compatibility impact', '이전 명세': 'Previous spec', '현재 요청': 'Current request', '새 명세': 'New spec', '(없음)': '(none)',
  '처리 방식 선택': 'Choose resolution', '현재 값 유지': 'Keep current value', '명세 값 반영': 'Use spec value', '선택 반영': 'Apply selected',
  '최근 컬렉션 커밋': 'Recent collection commits', '컬렉션을 저장소에 저장': 'Save collection to repository', '변경 내용 확인 후 커밋': 'Review changes and commit',
  '커밋하지 않은 파일 변경이 없습니다.': 'No uncommitted file changes.', '새로고침': 'Refresh', '변경 내용': 'Changes', '커밋 메시지': 'Commit message', '커밋': 'Commit',
  '컬렉션을 커밋했습니다.': 'Collection committed.', '지금 컬렉션을 저장소의 파일에 씁니다. 커밋은 하지 않습니다.': 'Writes the current collection to the file in the repository. Does not commit.',
  'open-api.collection.json만 커밋합니다. 스테이징한 다른 파일은 그대로 둡니다. Push와 Pull은 쓰던 Git 도구로 하세요.': 'Commits only open-api.collection.json. Other staged files are left as they are. Use your usual Git tool to Push and Pull.',
};
const PATTERNS = [
  [/^Breaking Change (\d+)개 감지$/, 'Breaking changes detected: $1'],
  [/^(.+) · 추가$/, '$1 · Added'], [/^(.+) · 수정$/, '$1 · Updated'], [/^(.+) · 삭제$/, '$1 · Removed'],
  [/^필수 (\S+) 파라미터 (.+?)이\(가\) 추가됩니다\.$/, 'Required $1 parameter $2 is added.'],
  [/^작업 (.+?)이\(가\) 명세에서 제거됩니다\.$/, 'Operation $1 is removed from the specification.'],
  [/^충돌 (\d+)개$/, 'Conflicts: $1'], [/^(.+) 충돌 해결$/, 'Resolve $1 conflict'],
  [/^(\d+)개 선택 · 충돌 처리 방식을 선택하세요\.$/, '$1 selected · Choose how to resolve conflicts.'], [/^(\d+)개 선택$/, '$1 selected'],
  [/^(.+) 반영$/, 'Apply $1'], [/^브랜치: (.+)$/, 'Branch: $1'], [/^(?:Insert )?(\d+)번 앞에 엔드포인트.*$/, 'Insert endpoint before step $1'],
];
const ATTRIBUTES = ['title', 'aria-label', 'placeholder'];

export function toEnglish(text) {
  const label = text.trim();
  if (!/[가-힣]/.test(label)) return text;
  const pattern = Object.hasOwn(LABELS, label) ? null : PATTERNS.find(([test]) => test.test(label));
  return text.replace(label, () => LABELS[label] ?? (pattern ? label.replace(...pattern) : label));
}
function translate(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const next = toEnglish(node.data);
    if (next !== node.data) node.data = next;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  for (const name of ATTRIBUTES) {
    const value = node.getAttribute(name), next = value && toEnglish(value);
    if (next && next !== value) node.setAttribute(name, next);
  }
  node.childNodes.forEach(translate);
}
export function fillEnglishGaps() {
  translate(document.body);
  new MutationObserver(records => records.forEach(record => record.type === 'childList' ? record.addedNodes.forEach(translate) : translate(record.target)))
    .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
}
