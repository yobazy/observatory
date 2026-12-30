import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage, src, until } from "./support/page.mjs";
import { withFluidPlan, FLUID_PLAN_LINE } from "../src/nebula/fluidPlanLine.ts";
import { withoutAdded } from "../src/nebula/addedLines.ts";
import { CHAT_LINE } from "../src/nebula/chatLine.ts";
import { progressIn } from "../src/nebula/workspaceProgress.ts";

const say = (text, kind = "claude") => ({ kind, n: 1, steps: [], text, at: 5 });
const list = (lines) => say("~~~obs-checklist\nLaunch\n" + lines + "\n~~~");
const plan = (todos, ok = true) => ({
  n: 4, kind: "steps", at: 9, steps: [{ tool: "TodoWrite", ok, input: { todos } }],
});

test("the latest checklist survives conversation, respects sent ticks and can reopen", () => {
  const a = list("[x] Film\n[ ] Price");
  const b = list("[ ] Price\n[ ] Film\n[-] Printing");
  const entries = [a, say("I've done these from “Launch”:\n- Price", "you"), b,
    say("I've done these from “Launch”:\n- Film", "you"), ...Array(40).fill(say("Everything is done."))];
  assert.deepEqual(progressIn(entries), [{title:"Launch", tasks:[
    { content:"Price", status:"pending" }, { content:"Film", status:"completed" },
  ], at: 5}]);
  assert.deepEqual(progressIn([say("All shipped."), say(a.text,"you")]), []);
  assert.equal(b.text.includes("[x]"), false);
});

test("matching task updates advance the list once and unrelated turn plans expire", () => {
  const items = list("[ ] Film\n[ ] Price");
  const tasks = [{content:"Film",status:"in_progress"}, {content:"Price",status:"completed"}];
  assert.deepEqual(progressIn([items,plan([...tasks].reverse())]), [{title:"Launch",tasks,at:5}]);
  assert.equal(progressIn([items,plan(tasks,false)])[0].tasks[1].status,"pending");
  assert.deepEqual(progressIn([items,plan([{content:"Audit"}])]).map((l)=>[l.title,l.at]),[["Launch",5],["Current turn",9]]);
  assert.deepEqual(progressIn([plan(tasks),say("Next?","you")]),[]);
});

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { setState, getState } from "${src}nebula/store.ts";
import { WorkspacePlan } from "${src}components/WorkspacePlan.tsx";
import { useReaderProgress } from "${src}components/WorkspaceProgress.tsx";
import { readCard } from "${src}nebula/replycard.ts";
const make=(id,name)=>({id,name,kind:"claude",role:"worker",worktree_id:"w",archived:false,
 session_id:id,alive:true,unseen:true,status:"finished",status_changed_at:100,recent_prompts:[]});
const agents={a:make("a","Product page"),b:make("b","Checkout"),c:make("c","Other"),d:{...make("d","Old"),archived:true}};
const ws={id:"shop",name:"Summer collection",machine:null,repo:"/shop",at:1,threads:["a","b","d"],
 plan:[{id:"manual",text:"Review with Sam",done:false}]};
setState({agents,view:"sessions",worktrees:{w:{id:"w",project_id:"p",path:"/shop",is_main:true}},projects:{p:{id:"p",name:"Northwind",repo_path:"/shop"}},
 prefs:{workspaces:[ws]}});
const question={agent:agents.b,n:12,earlier:[],card:{...readCard(""),asks:[{n:1,text:"Where should the delivery estimate appear?",options:[{letter:"A",label:"Below the price"},{letter:"B",label:"Beside the buy button"}]}]}};
window.questions=[question,{...question,agent:agents.c}];
window.reads=[];
const entry=(title,items)=>({kind:"claude",n:1,steps:[],at:new Date().setHours(19,42,0,0)/1000,text:"~~~obs-checklist\\n"+title+"\\n"+items+"\\n~~~"});
const checkout=mark=>({entries:[entry("Delivery",mark+" Check the shipping estimate\\n[ ] Test international addresses")]});
window.read=a=>{
  window.reads.push(a.id);
  if (a.id==="d") return {entries:[entry("Old plan","[x] Print\\n[ ] Post")]};
  return a.status_changed_at===100 ? new Promise(resolve=>window.release=()=>resolve(checkout("[ ]"))) : checkout("[x]");
};
window.advance=()=>{
  window.questions=[];
  setState({agents:{...agents,b:{...agents.b,status_changed_at:101}}});
};
const entries=[entry("Before launch","[x] Choose photos\\n[ ] Check the price on mobile")];
function View(){
  useReaderProgress(true,agents.a,entries);
  return <div style={{width:370,padding:18}}><WorkspacePlan ws={ws} current="a"/></div>;
}
createRoot(document.getElementById("root")).render(<View/>);`;

const swap = {
  "/nebula/decisions.ts": (s) => s.replace("return useSyncExternalStore(listen, () => list);","return window.questions;")
    .replace(/(export async function transcriptOf.*?\{\n)/,"$1 return window.read(agent);\n"),
};
async function setup(t) {
  const {page,ready}=await openPage(t,PAGE,{before:[()=>localStorage.setItem("observatory.homeLayout","fluid")],swap});
  page.setDefaultTimeout(6000);
  await ready(page.locator(".ws-auto"));
  return page;
}

test("Fluid Plan follows only its members, reuses the open chat and rejects a late result", {timeout:90000}, async(t)=>{
  const page=await setup(t);
  const reads=()=>page.evaluate(()=>window.reads);
  await until(reads,["b"]);
  assert.equal(await page.locator(".ws-question").count(),1);
  await page.locator(".ws-question").click();
  await page.getByRole("button",{name:"A · Below the price"}).click();
  assert.equal(await page.getByRole("button",{name:"Send to Checkout"}).isEnabled(),true);
  await page.evaluate(()=>window.advance());
  await until(()=>page.locator(".ws-auto-title").allTextContents(),["Before launch · 1 of 2 done","Delivery · 1 of 2 done"]);
  await page.evaluate(()=>window.release());
  await page.locator(".ws-auto-thread summary").last().click();
  assert.equal(await page.locator(".ws-auto-asks").count(),0);
  assert.match(await page.locator(".ws-auto").innerText(),/✓Check the shipping estimate|✓\s+Check the shipping estimate/);
  assert.equal(await page.locator(".ws-step-text").innerText(),"Review with Sam");
  assert.deepEqual(await reads(),["b","b"]);
  // An archived thread's list is read once you open it, and says it's final.
  assert.deepEqual(await page.locator(".ws-auto-age").allTextContents(),["Live, updated 7:42 PM","Live, updated 7:42 PM"]);
  await page.getByText("Archived threads · 1").click();
  await until(()=>page.locator(".ws-auto-age").allTextContents(),["Live, updated 7:42 PM","Live, updated 7:42 PM","Final, thread archived"]);
  assert.equal(await page.locator(".ws-auto-title").last().innerText(),"Old plan · 1 of 2 done");
  assert.deepEqual(await reads(),["b","b","d"]);
});

test("the agent gets one plan reminder without changing commands or chat-only sessions", () => {
  const sent = withFluidPlan("Go ahead", []);
  assert.ok(sent.endsWith(FLUID_PLAN_LINE));
  assert.equal(withoutAdded(sent), "Go ahead");
  assert.equal(withFluidPlan("Continue", [say(sent,"you")]), "Continue");
  assert.equal(withFluidPlan("Hello", [say(CHAT_LINE,"you")]), "Hello");
  for (const command of ["", " ! git status", "/review main", "# note"]) {
    assert.equal(withFluidPlan(command, []), command);
  }
});
