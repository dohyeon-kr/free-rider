// execFile errors start with the full command line. Show the cause instead.
const { tr } = require("../../i18n.mjs");

const explained = () => [
  [/not a git repository/i,
    tr("선택한 폴더는 Git 저장소가 아닙니다. 저장소 폴더를 고르거나 '새 저장소 만들기'를 사용하세요.")],
  [/dubious ownership/i,
    tr("이 폴더의 소유자가 현재 사용자와 달라 Git이 열지 않았습니다. 폴더 소유자를 확인하세요.")],
  [/tell me who you are|unable to auto-detect email|empty ident name/i,
    tr("커밋에 쓸 Git 이름과 이메일이 없습니다. 터미널에서 git config --global user.name과 user.email을 설정한 뒤 다시 커밋하세요.")],
  [/index\.lock/i,
    tr("다른 Git 작업이 진행 중입니다. 끝난 뒤 다시 시도하세요. 계속되면 저장소의 .git/index.lock 파일을 확인하세요.")],
  [/during a merge|unmerged|fix conflicts/i,
    tr("저장소가 병합 중입니다. Git 클라이언트에서 병합을 끝낸 뒤 다시 시도하세요.")],
  [/gpg|failed to sign|signing failed/i,
    tr("커밋 서명에 실패했습니다. Git 서명 설정을 확인하세요.")],
  [/cannot change to|no such file or directory/i,
    tr("연결한 폴더를 찾을 수 없습니다. 옮기거나 지웠다면 저장소를 다시 여세요.")],
];
function gitError(error) {
  if (error?.code === "ENOENT" && String(error.syscall || "").startsWith("spawn"))
    return Error(tr("Git을 찾을 수 없습니다. Git을 설치한 뒤 다시 시도하세요."), { cause: error });
  if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return Error(tr("Git 출력이 너무 커서 표시할 수 없습니다. Git 클라이언트에서 확인하세요."), { cause: error });
  if (error?.killed)
    return Error(tr("Git 작업이 제한 시간 안에 끝나지 않았습니다."), { cause: error });
  if (typeof error?.stderr !== "string") return error;
  // git prints some commit failures, such as "nothing to commit", on stdout.
  const output = (error.stderr.trim() || String(error.stdout || "").trim()).slice(-600);
  const known = explained().find(([pattern]) => pattern.test(output));
  return Error(known ? known[1] : tr`Git 작업에 실패했습니다: ${output || tr`종료 코드 ${error.code}`}`, { cause: error });
}
module.exports = { gitError };
