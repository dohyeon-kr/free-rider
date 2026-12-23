const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { safeStorage } = require("electron");

// Runs only from smoke.cjs: every dialog of the app, where typing goes when it opens, and
// typing into it with the keyboard. Also what the page says when it cannot draw at start.
const received = [];
function serve(req, res) {
  if (!req.url.startsWith("/dialogs/")) return false;
  received.push(`${req.method} ${req.url}`);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Set-Cookie", "dialogs=1; Path=/dialogs");
  res.end(req.url.endsWith("/spec") ? JSON.stringify({
    openapi: "3.0.3", info: { title: "Dialogs", version: "1" }, servers: [{ url: `http://${req.headers.host}/dialogs` }],
    paths: { "/added": { get: { summary: "Added", responses: { 200: { description: "OK" } } } } },
  }) : `{"name":"Rider"}`);
  return true;
}

// Short words for pressing what is on the screen.
const WORDS = `const $=(s)=>document.querySelector(s), all=(s)=>[...document.querySelectorAll(s)];
const click=(text,scope="#view")=>{ const node=all(scope+" button").find((item)=>item.textContent.trim()===text&&!item.disabled); if(!node) throw Error("no button: "+text); node.click(); };
const menu=(of,text)=>{ all("button").find((item)=>item.ariaLabel===of).click(); click(text,".menu"); };
const tabMenu=(name,text)=>{ all(".work-tab").find((item)=>item.querySelector(".label").textContent===name).dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:300,clientY:30})); click(text,".menu"); };
const type=(node,value)=>{ node.value=value; node.dispatchEvent(new Event("input",{bubbles:true})); };
const edit=()=>type($("#requestUrl"),$("#requestUrl").value+"x");
const tree=(name)=>all("#tree .tree-label").find((item)=>item.textContent.includes(name)).click();
const dialogButton=(text)=>click(text,"#dialog");`;

const CANCEL = "dialogCancel", CLOSE = "dialogConfirm", NAME = "dialogName";
// [title, how a person opens it, where the focus must be]
const DIALOGS = [
  ["새 요청", `$("#newRequest").click()`, NAME],
  ["새 폴더", `menu("Dialogs 메뉴","새 폴더")`, NAME],
  ["컬렉션 이름 변경", `menu("Dialogs 메뉴","이름 변경")`, NAME],
  ["컬렉션 내보내기", `menu("Dialogs 메뉴","컬렉션 내보내기")`, "shareIncludeSecrets"],
  ["컬렉션 내보내기", `menu("Plain 메뉴","컬렉션 내보내기")`, CANCEL],
  ["컬렉션 삭제", `menu("Dialogs 메뉴","컬렉션 삭제")`, CANCEL],
  ["폴더 삭제", `menu("members 폴더 메뉴","폴더 삭제")`, CANCEL],
  ["요청 이름 변경", `tree("Read"); menu("요청 메뉴","이름 변경")`, NAME],
  ["요청 이동", `tree("Read"); menu("요청 메뉴","폴더로 이동")`, "폴더 경로 (비우면 컬렉션 맨 위)"],
  ["요청 삭제", `tree("Read"); menu("요청 메뉴","삭제")`, CANCEL],
  ["폴더 이름 변경", `menu("members 폴더 메뉴","폴더 설정"); click("이름 변경")`, NAME],
  ["컬렉션 문서", `$("#collectionHome").click(); click("문서 편집")`, "컬렉션 문서"],
  ["새 컬렉션", `$("#newCollection").click()`, "빈 컬렉션으로 시작"],
  ["새 컬렉션", `$("#newCollection").click(); dialogButton("빈 컬렉션으로 시작")`, NAME],
  ["OpenAPI로 시작하기", `$("#newCollection").click(); dialogButton("OpenAPI로 시작하기")`, "명세 URL"],
  ["키보드 단축키", `$("#shortcuts").click()`, CLOSE],
  ["설정", `$("#settingsButton").click()`, "languageSelect"],
  ["요청 변경 저장", `tree("Read"); edit(); $(".work-tab.active .close").click()`, CANCEL],
  ["다른 탭 닫기", `$("#collectionHome").click(); tabMenu("Dialogs","다른 탭 닫기")`, CANCEL],
  ["새 환경", `$("#envButton").click(); click("새 환경")`, NAME],
  ["환경 이름 변경", `$("#envButton").click(); click("이름 변경")`, NAME],
  ["환경 삭제", `$("#envButton").click(); click("삭제",".env-details .page-heading")`, CANCEL],
  ["환경 파일 다시 읽기", `$("#envButton").click(); click("Linked",".env-list"); click("다시 읽기")`, CANCEL],
  ["새 코스", `$("#runnerButton").click(); click("새 코스")`, NAME],
  ["코스 이름 변경", `$("#runnerButton").click(); click("이름 변경")`, NAME],
  ["코스 삭제", `$("#runnerButton").click(); click("삭제",".ride-toolbar")`, CANCEL],
  ["엔드포인트 삽입", `$("#runnerButton").click(); $("#addEndpoints").click()`, "엔드포인트 검색"],
  ["Mock 시나리오 삭제", `$("#mockButton").click(); type($("#view [placeholder^='예: 로그인 실패']"),"Slow"); click("새 시나리오"); click("시나리오 삭제")`, CANCEL],
  ["Mock 규칙 삭제", `$("#mockButton").click(); { const list=$("[aria-label='Mock 시나리오 편집']"); list.value=""; list.dispatchEvent(new Event("change",{bubbles:true})); } click("삭제",".mock-rule-head")`, CANCEL],
  ["조건부 응답 제거", `$("#mockButton").click(); click("제거",".mock-scenario")`, CANCEL],
];

async function run({ js, poll, win, baseUrl, workspacePath }) {
  const mod = process.platform === "darwin" ? "meta" : "control";
  const pause = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
  const page = (code) => js(`(async()=>{ ${WORDS} ${code} })()`);
  const read = (expression) => page(`return ${expression};`);
  const until = (expression) => poll(() => read(expression)).catch(async () => { throw Error(`never true: ${expression} (${await read('[$("#dialog").open, $("#dialogTitle").textContent, $("#status").textContent].join(" / ")')})`); });
  const key = async (keyCode, ...modifiers) => {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode, modifiers });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await pause();
  };
  // One key per letter, as on a keyboard: a list with the focus would take them too.
  const write = async (text) => {
    await until(`document.activeElement.matches("input")`);
    for (const keyCode of text) for (const type of ["keyDown", "char", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode });
    await pause();
  };
  const open = (title) => until(`$("#dialog").open && $("#dialogTitle").textContent===${JSON.stringify(title)}`);
  const focus = () => read(`(({id,ariaLabel,labels,textContent})=>id||ariaLabel||labels?.[0]?.querySelector("span")?.textContent||textContent.trim())(document.activeElement)`);
  const stored = async () => JSON.parse(safeStorage.decryptString(await fs.readFile(workspacePath)));
  const start = async (value) => {
    if (value) await js(`window.client['workspace-save'](${JSON.stringify(value)})`);
    await js(`window.client['set-dirty'](false)`);
    const loaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
    win.webContents.reload();
    await loaded;
    await until("Boolean(window.appReady)");
    await js("window.appReady");
  };

  const request = (id, name, method, group = "", more = {}) => ({
    id, name, method, url: `{{baseUrl}}/dialogs/${id}`, group, query: [], headers: [], vars: [], body: "", manual: true, authConfig: { type: "none" }, ...more,
  });
  const collection = (id, title, more = {}) => ({
    id, version: 3, title, description: "", source: "", folders: [], vars: [], headers: [], authConfig: { type: "none" }, requests: [],
    environments: [{ id: id + "-local", name: "Local", values: { baseUrl } }], ...more,
  });
  const rule = { method: "GET", path: "/loose", mode: "mock", status: 200, responseMode: "custom", body: "{}" };
  const workspace = () => ({
    collections: [
      collection("dialogs", "Dialogs", {
        authConfig: { type: "bearer", token: "typed-in-secret" },
        folders: [{ path: "members", vars: [], headers: [], authConfig: { type: "inherit" } }],
        requests: [request("read", "Read", "GET"), request("write", "Write", "POST"), request("member", "Member", "GET", "members")],
        environments: [
          { id: "local", name: "Local", values: { baseUrl } }, { id: "staging", name: "Staging", values: { baseUrl, BASE_URL: "before" } },
          { id: "linked", name: "Linked", values: {}, file: { path: "/nowhere/.env", text: "", revision: "0" } },
        ],
        mock: { rules: [rule, { ...rule, path: "/dialogs/read", when: { query: { page: "2" } } }], scenarios: [] },
        syncUndo: { requests: [], title: "Dialogs", lastSync: "" },
      }),
      collection("plain", "Plain", { requests: [request("only", "Only", "GET")], environments: [{ id: "plain-local", name: "Local", values: {} }] }),
    ],
    activeCollection: "dialogs", tabs: [], activeTab: null, selectedEnvironments: {}, layout: "vertical",
  });
  await start(workspace());

  const wrong = [], seen = [];
  const compare = async (title, expected) => {
    await open(title);
    await pause(30);
    const actual = await focus();
    seen.push([title, actual]);
    if (actual !== expected) wrong.push(`${title}: ${actual}, not ${expected}`);
  };
  const row = async ([title, code, expected]) => {
    try {
      await page(code);
      await compare(title, expected);
    } catch (error) { wrong.push(`${title}: ${error.message}`); }
    await page(`all(".menu:popover-open").forEach((item)=>item.hidePopover()); $("#dialog").close()`);
  };
  for (const item of DIALOGS) await row(item);

  // Those that need an answer, a proxy, a repository or a changed specification first.
  await start(workspace());
  await page(`tree("Read"); $("#sendRequest").click()`);
  await until(`$("#sendRequest").textContent==="Send" && !!$(".response-pane [data-tab=headers]")`);
  await page(`if (!$("#networkDrawer .network-list")) $("#networkButton").click()`);
  await until(`!!$("#networkDrawer .network-entry")`);
  const entry = (text) => `$("#networkDrawer .network-entry").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:300,clientY:300})); click(${JSON.stringify(text)},".menu")`;
  await row(["이 응답을 Mock 규칙으로", entry("이 응답을 Mock 규칙으로"), "목킹할 컬렉션"]);
  await row(["Track → 코스에 추가", entry("코스에 추가"), "대상 코스"]);
  await row(["Track · Mock Proxy 연결", `click("Mock Proxy 연결","#networkDrawer")`, "Local Port"]);
  await page(`click("Cookie Jar","#networkDrawer")`);
  await until(`!!$(".network-jar")`);
  await row(["쿠키 모두 삭제", `click("모두 삭제",".network-jar")`, CANCEL]);
  await page(`click("닫기",".network-jar")`);
  await row(["Track 기록 지우기", `click("기록 지우기","#networkDrawer")`, CANCEL]);
  await page(`$("#networkButton").click(); tree("Write"); $(".response-pane [data-tab=compare]").click()`);
  await row(["Staging 환경으로 보낼까요?", `$(".compare-send").click(); click("Staging",".menu")`, CANCEL]);
  await page(`$("#envButton").click(); click("Staging",".env-list")`);
  await row([".env 값 가져오기", `click(".env 값 가져오기")`, CANCEL]);
  await page(`click("Local",".env-list"); $("#runnerButton").click(); $("#addEndpoints").click(); all(".endpoint-insert-item").find((item)=>item.textContent.includes("Read")).click(); $("#dialog").close(); $("#runSelected").click()`);
  await until(`all("#view .ride-step button").some((item)=>item.textContent==="결과")`);
  await row(["Read 실행 결과", `click("결과",".ride-step")`, CLOSE]);
  await row(["새 Git 저장소 만들기", `$("#gitButton").click(); $("#gitCreateRepository").click()`, "gitCreateParent"]);
  await row(["직전 명세 반영 복원", `$("#specButton").click(); $("#undoSync").click()`, CANCEL]);
  await page(`$("#gitButton").click(); click("저장소 폴더 열기")`);
  await until(`all("#view button").some((item)=>item.textContent==="컬렉션을 저장소에 저장")`);
  await row(["컬렉션을 저장소에 저장", `click("컬렉션을 저장소에 저장")`, "shareIncludeSecrets"]);
  await page(`click("컬렉션을 저장소에 저장"); $("#dialogConfirm").click()`);
  await until(`!$("#dialog").open`);
  await row(["변경 내용 확인 후 커밋", `$("#gitCommit").click()`, "gitCommitMessage"]);
  // Applying a specification asks for the address first, then for a commit.
  await page(`$("#envButton").click(); type(all("#view .env-details input").find((item)=>item.value.startsWith("http")),""); $("#specButton").click(); type($("[placeholder='https://api.example.com/openapi.json']"),${JSON.stringify(baseUrl + "/dialogs/spec")}); click("명세 동기화")`);
  await until(`!!$("#applySyncSelection")`);
  await row(["baseUrl 등록", `$("#applySyncSelection").click()`, "suggestedBaseUrl"]);
  await row(["동기화 결과를 커밋할까요?", "", "syncCommitMessage"]);

  assert.deepEqual(wrong, []);

  // The keyboard alone: open, type, Enter.
  await start(workspace());
  await page(`tree("Read")`);
  const tab = (name) => until(`!$("#dialog").open && $(".work-tab.active .label").textContent===${JSON.stringify(name)}`);
  await key("N", mod);
  await open("새 요청");
  await write("search");
  assert.deepEqual(await read(`[$("#dialogName").value, $("#dialogRequestType").value]`), ["search", "http"]);
  await key("Enter");
  await tab("search");
  assert.equal(await read(`!!$("#httpMethod")`), true, "an HTTP request was made");
  await key("R", mod, "shift");
  await open("요청 이름 변경");
  await until(`document.activeElement.id==="dialogName"`);
  await page(`$("#dialogName").select()`);
  await write("found");
  await key("Enter");
  await tab("found");
  await page(`$("#newCollection").click()`);
  await open("새 컬렉션");
  await key("Enter");
  await until(`!!$("#dialogName")`);
  await write("typed");
  await key("Enter");
  await until(`!$("#dialog").open && $("#activeTitle").textContent==="typed"`);
  for (const [title, code, done] of [
    ["새 폴더", `menu("Dialogs 메뉴","새 폴더")`, `$(".work-tab.active .label").textContent.includes("typed-1") && $("#tree").textContent.includes("typed-1")`],
    ["새 환경", `$("#envButton").click(); click("새 환경")`, `$("#environmentSelect").selectedOptions[0].text==="typed-2"`],
    ["새 코스", `$("#runnerButton").click(); click("새 코스")`, `$("#rideSelect").selectedOptions[0].text==="typed-3"`],
  ]) {
    await page(code);
    await open(title);
    await write(done.match(/typed-\d/)[0]);
    await key("Enter");
    await until(`!$("#dialog").open && !!(${done})`);
  }
  await page(`$("#addEndpoints").click()`);
  await open("엔드포인트 삽입");
  await write("Read");
  await key("Enter");
  await until(`all("#view .ride-step").length===1`);
  await page(`$("#dialog").close()`);
  // Enter on a question that cannot be taken back answers no.
  const before = received.length;
  await page(`tree("Read"); menu("요청 메뉴","삭제")`);
  await open("요청 삭제");
  await key("Enter");
  await until(`!$("#dialog").open`);
  await page(`tree("Write"); $(".response-pane [data-tab=compare]").click(); $(".compare-send").click(); click("Staging",".menu")`);
  await open("Staging 환경으로 보낼까요?");
  await key("Enter");
  await until(`!$("#dialog").open`);
  await pause(150);
  assert.equal(await read(`all("#tree .tree-name").some((item)=>item.textContent==="Read")`), true);
  assert.equal(received.length, before);

  // A tab this version cannot draw: the page says so, works, and keeps what was stored.
  const newer = workspace();
  newer.tabs = [{ cid: "dialogs", kind: "from-the-future", id: "x" }, { cid: "dialogs", kind: "request", id: "read" }];
  newer.activeTab = "dialogs|from-the-future|x";
  await start(newer);
  await open("마지막에 보던 탭을 열지 못했어요");
  assert.equal(await read(`[...document.body.children].some((item)=>item.inert)`), false);
  await key("Enter");
  await until(`!$("#dialog").open`);
  await page(`tree("Write"); edit()`);
  await key("S", mod);
  await until(`$("#status").textContent.includes("저장했습니다") && !$(".work-tab.active .dirty-dot")`);
  const kept = await stored();
  assert.deepEqual(kept.collections.map(({ title, requests }) => [title, requests.length]), [["Dialogs", 3], ["Plain", 1]]);
  assert.match(kept.collections[0].requests.find(({ id }) => id === "write").url, /writex$/);
  assert.ok(kept.tabs.some(({ kind }) => kind === "from-the-future"));

  // Nothing of it can be drawn: an empty page that says why, and the file is not replaced.
  const copies = async () => (await fs.readdir(path.dirname(workspacePath))).filter((name) => name.startsWith("workspace.enc.unreadable-"));
  const had = await copies();
  await start({ ...workspace(), tabs: [null] });
  const original = await fs.readFile(workspacePath);
  await open("저장된 작업 공간을 열지 못했습니다");
  assert.deepEqual(await read(`[[...document.body.children].some((item)=>item.inert), $("#activeTitle").textContent]`), [false, "My API Collection"]);
  assert.ok(original.equals(await fs.readFile(workspacePath)));
  await page(`$("#dialogCancel").click(); $("#saveWorkspace").click()`);
  await until(`$("#status").textContent.includes("저장했습니다")`);
  const [copy, ...more] = (await copies()).filter((name) => !had.includes(name));
  assert.deepEqual(more, []);
  assert.ok(original.equals(await fs.readFile(path.join(path.dirname(workspacePath), copy))), "the file was kept before the first save");
  // Trying again reads the file as it is now.
  await start({ ...workspace(), tabs: [null] });
  await open("저장된 작업 공간을 열지 못했습니다");
  await fs.writeFile(workspacePath, safeStorage.encryptString(JSON.stringify(workspace())));
  await page(`$("#dialogConfirm").click()`);
  await until(`!$("#dialog").open && $("#activeTitle").textContent==="Dialogs"`);
  console.log(`[smoke] ${seen.length} dialogs start where typing belongs`);
}
module.exports = { serve, run };
