import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {createRequire} from "node:module";
import * as rules from "../src/ui/mock-rules.mjs";
import {applyCapturedRule,prepareCapturedRule} from "../src/ui/mock-capture.mjs";
import {tr} from "../src/i18n.mjs";

const {responseFor}=createRequire(import.meta.url)("../src/modules/mock/schema.cjs");
const ui=new URL("../src/ui/",import.meta.url);

// The real "이 응답을 Mock 규칙으로" dialog of app.js with stand-ins for the page.
async function dialog(pattern,body){
  const source=fs.readFileSync(new URL("app.js",ui),"utf8");
  const start=source.indexOf("async function captureNetworkResponse("), end=source.indexOf("async function manageTrackProxy(",start);
  assert.ok(start>=0&&end>start);
  const buttons={}, made=[];
  const el=(name,props={})=>{const node={name,textContent:"",...props,querySelector:()=>({}),append(){}};made.push(node);return node;};
  const collection={id:"c",title:"API",mock:{rules:[]},requests:[{id:"r",method:"GET",url:"{{baseUrl}}/r",
    responses:{200:{content:{"application/json":{schema:{type:"object",properties:{code:{type:"string",pattern}}}}}}}}]};
  let confirm;
  const context={...rules,applyCapturedRule,prepareCapturedRule,tr,el,state:{collections:[collection]},c:()=>collection,
    button:(text,run)=>{buttons[text]=run;return el("button");},field:()=>el("label"),select:()=>el("select"),textarea:()=>el("textarea"),
    modal:(_title,_content,run)=>{confirm=run;},mark(){},open(){},status(){},mockServerConfig(){},
    api:{"mock-candidate":async()=>({collectionId:"c",requestId:"r",method:"GET",path:"/r",status:200,contentType:"application/json",body:JSON.stringify(body)}),
      "mock-state":async()=>({}),"mock-preview":async(request,rule)=>{try{return responseFor(request,rule);}catch(error){throw Error(error.message);}}}};
  await vm.runInNewContext(source.slice(start,end)+";captureNetworkResponse('entry')",context);
  const said=made.find((node)=>node.role==="alert");
  return {collection,check:async()=>{await buttons["DTO 검증"]();return said.textContent;},add:async()=>{const added=await confirm();return {added,said:said.textContent};}};
}

test("adding a response as a Mock rule says so when its check could not finish",async()=>{
  const slow=await dialog("^(a+)+$",{code:"a".repeat(40)+"!"});
  assert.match(await slow.check(),/^검사를 끝내지 못했어요.*오래 걸려/);
  const {added,said}=await slow.add();
  assert.equal(added,false);
  assert.match(said,/^추가 실패: 검사를 끝내지 못했어요/);
  assert.equal(slow.collection.mock.rules.length,0);
});

test("a response that does not fit, or fits, is told as before",async()=>{
  const wrong=await dialog("^b$",{code:"a"});
  assert.match(await wrong.check(),/^검증 실패: .*pattern mismatch/);
  assert.match((await wrong.add()).said,/^추가 실패: Response violates/);
  const right=await dialog("^a$",{code:"a"});
  assert.equal(await right.check(),"검증 통과: HTTP 200");
  assert.equal((await right.add()).added,true);
});

test("no screen words a failed check on its own, so all of them tell a stopped one apart",()=>{
  const own=fs.readdirSync(ui).filter((name)=>/\.m?js$/.test(name)&&name!=="mock-rules.mjs"&&fs.readFileSync(new URL(name,ui),"utf8").includes("검증 실패"));
  assert.deepEqual(own,[]);
});
