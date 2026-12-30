import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage, src, still, until } from "./support/page.mjs";
import { readThoughts, scopeOf, together } from "../src/nebula/fluidIdeas.ts";

test("ideas stay scoped and quoted, and invalid stored records don't prevent recovery", () => {
  const v = { id:"v", at:1, scope:scopeOf("a","gallery"), from:"a", session:"one", title:"Film", text:"Opening\nScene", work:"notes", context:"Hero" };
  assert.equal(scopeOf("a","gallery"), scopeOf("b","gallery"));
  assert.notEqual(scopeOf("a","gallery"), scopeOf("gallery"));
  assert.deepEqual(readThoughts(JSON.stringify([null, v, {...v, entry:"4"}, {...v, picture:{}}])), [v]);
  assert.deepEqual(readThoughts("bad"), []);
  assert.match(together([v,v]), /A · Film \(Hero\)\n> Opening\n> Scene\n\nB · Film/);
});

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { setState, getState } from "${src}nebula/store.ts";
import { FluidDesk } from "${src}components/FluidDesk.tsx";
import { draftFor, keepDraft } from "${src}nebula/drafts.ts";
import { readCard } from "${src}nebula/replycard.ts";
const make=(id,name,status,summary)=>({id,name,kind:"claude",role:"worker",worktree_id:"w",archived:false,
 session_id:id,alive:true,unseen:true,status,status_changed_at:100,recent_prompts:[{text:summary}]});
const agent=make("a","Edit the product page","running");
const guest=make("b","Checkout","finished");
const agents={a:agent,b:guest,c:make("c","Campaign photography","running","Check the crop on mobile"),
 d:make("d","Welcome film","running","Render the first cut"),e:make("e","Navigation","finished","Review the smaller menu")};
const ws={id:"shop",name:"Summer collection",machine:null,repo:"/shop",at:1,threads:["a","b"],plan:[]};
setState({agents,view:"sessions",worktrees:{w:{id:"w",project_id:"p",path:"/shop",is_main:true}},projects:{p:{id:"p",name:"Northwind",repo_path:"/shop"}},
 prefs:{workspaces:[ws,{...ws,id:"other",name:"Photography",threads:["c"]}]}});
window.sends=[];
window.question={agent:guest,n:12,earlier:[],card:{...readCard(""),asks:[{n:1,text:"Where should the delivery estimate appear?",options:[{letter:"A",label:"Below the price"},{letter:"B",label:"Beside the buy button"}]}]}};
window.arrive=()=>setState({agents:{...agents,c:{...agents.c,status:"finished",status_changed_at:200},d:{...agents.d,status:"finished",status_changed_at:201}}});
window.archive=()=>setState({agents:{...agents,b:{...agents.b,archived:true}}});
window.preview=()=>setState({preview:{files:[{from:"a",kind:"web",path:"observatory:tab1",page:{url:"https://example.org/shop",title:"Summer collection",nav:1}}],active:0}});
window.draft=()=>draftFor("a");
keepDraft("a","Keep the first line.");
const root=createRoot(document.getElementById("root"));
const plan="~~~obs-checklist\\nProduct page · Before launch\\n[x] Select the gallery photographs\\n[x] Check the type scale on mobile\\n[ ] Try two openings for the hero\\n[ ] Bring the buy button closer to the price\\n[ ] Confirm delivery timing with checkout\\n[ ] Review the final page at phone width\\n~~~";
const entries=[plan,"The gallery is ready. Which opening should we try first?"].map((text,n)=>({n,kind:"claude",text,steps:[]}));
root.render(<div className="fluid-stage" data-studio="left" style={{"--fs-work":"56%"}}>
 <FluidDesk where={{from:agent.id,root:"/shop",prUrl:null,turnEndedAt:null}} agent={agent} entries={entries} root="/shop" plans={{after:new Map()}} changes={new Map()} draft={window.draft()}/>
 <div className="fs-chat"><div className="rd-scroll"><div style={{height:2400}}>Chat</div></div><textarea aria-label="Owner" defaultValue={window.draft()}/></div>
</div>);`;

const swap = {
  "/nebula/decisions.ts": (s) => s.replace("return useSyncExternalStore(listen, () => list);","return [window.question];")
    .replace(/(export async function askingNow.*?\{\n)/,"$1 return window.gone ? null : window.question;\n")
    .replace(/(export function recheck.*?\{\n)/,"$1 return;\n"),
  "/nebula/answerSend.ts": (s) => s.replace(/(export function sendCard.*?\{\n)/,
    '$1 window.sends.push([w.agent.id,text]);releaseSend(w.agent.id);return Promise.resolve({phase:"sent"});\n'),
  "/reader/useTranscript.ts": (s) => s.replace(/(export function useTranscriptRead.*?\{\n)/,
    '$1 return { t:{entries:[{kind:"claude",n:1,text:"Delivery by Friday is available for this collection."}]},retry(){} };\n'),
};

async function setup(t) {
  const {page,ready}=await openPage(t,PAGE,{swap});
  await page.setViewportSize({width:1280,height:820});
  page.setDefaultTimeout(5000);
  await ready(page.locator(".flow-band"));
  const press=(name)=>page.getByRole("button",{name,exact:true}).click();
  return {page,press};
}

test("hold, compare, copy and combine, with a mounted page and no send", { timeout:90000 }, async(t)=>{
  const {page,press}=await setup(t);
  await page.evaluate(()=>window.preview());
  await press("Phone");
  await page.evaluate(()=>window.slot=document.querySelector(".card-preview"));
  await press("Ideas");
  for (const idea of ["Lead with a short film","Open on a still photograph"]) {
    await page.getByLabel("New idea").fill(idea);
    await press("Hold with snapshot");
    await page.getByText(idea,{exact:true}).first().waitFor();
  }
  await press("Compare");
  await page.locator(".flow-picture img").nth(1).waitFor();
  await page.getByLabel("Reveal saved page B").press("ArrowRight");
  await page.getByLabel("Copy ideas to another workspace").selectOption("other");
  await press("Copy");
  await page.getByLabel("How to combine the ideas").fill("Play the film on hover.");
  await press("Combine in draft");
  assert.match(await page.evaluate(()=>window.draft()),/^Keep the first line.[\s\S]+Play the film on hover.[\s\S]+A · Open[\s\S]+B · Lead/);
  assert.equal(await page.evaluate(()=>window.slot===document.querySelector(".card-preview")),true);
  assert.equal(await page.locator(".is-phone-width").count(),1);
  assert.deepEqual(await page.evaluate(()=>window.sends),[]);
  await page.reload();
  await press("Ideas · 2");
  assert.equal(await page.locator(".flow-thought").count(),2);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("observatory.fluid.ideas")).length),4);
});

test("answer the named thread once, preserving my draft and scroll, and refuse a vanished question", { timeout:90000 },async(t)=>{
  const {page,press}=await setup(t);
  await page.evaluate(()=>document.querySelector(".rd-scroll").scrollTop=650);
  await press("Activity across projects");
  await press("A · Below the price");
  await page.evaluate(()=>window.gone=true);
  await press("Send to Checkout");
  await page.getByRole("alert").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.sends),[]);
  await page.evaluate(()=>window.gone=false);
  await press("B · Beside the buy button");
  await press("Send to Checkout");
  await until(()=>page.evaluate(()=>window.sends),[["b","1 B"]]);
  await press("Back to chat");
  await still(page);
  assert.equal(await page.evaluate(()=>document.querySelector(".rd-scroll").scrollTop),650);
  assert.equal(await page.getByLabel("Owner").inputValue(),"Keep the first line.");
  await page.getByLabel("Owner").focus();
  await page.evaluate(()=>window.arrive());
  await page.locator(".flow-arrival").waitFor();
  assert.equal(await page.locator(".flow-arrival").count(),1);
  assert.equal(await page.getByLabel("Owner").evaluate(el=>el===document.activeElement),true);
});

test("guest drafts stay separate, with a keyboard way back on a narrow screen", { timeout:90000 },async(t)=>{
  const {page,press}=await setup(t);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.setViewportSize({width:414,height:860});
  await press("+ Bring in");
  await page.locator(".fs-room").filter({hasText:"Checkout"}).click();
  await press("Add work to draft");
  const draft=page.getByLabel("Message to Checkout");
  assert.match(await draft.inputValue(),/Before launch/);
  await draft.press("Escape");
  await still(page);
  await press("+ Bring in");
  await page.locator(".fs-room").filter({hasText:"Checkout"}).click();
  await draft.waitFor();
  assert.match(await draft.inputValue(),/Before launch/);
  assert.equal(await page.evaluate(()=>window.draft()),"Keep the first line.");
  const panel=await page.locator(".flow-panel").boundingBox();
  const work=await page.locator(".fs-desk:not(.flow-panel)").boundingBox();
  assert.ok(panel.y >= work.y + work.height - 1 && panel.width === 414);
  await press("Quote in my reply");
  assert.match(await page.evaluate(()=>window.draft()),/Delivery by Friday/);
  assert.deepEqual(await page.evaluate(()=>window.sends),[]);
});

test("a guest archived meanwhile can still be read and quoted, and can't be sent to", { timeout: 90000 }, async (t) => {
  const { page, press } = await setup(t);
  await press("+ Bring in");
  await page.locator(".fs-guests .fs-room", { hasText: "Checkout" }).click();
  await page.getByLabel("Message to Checkout").waitFor();
  await page.evaluate(() => window.archive());
  await page.getByText("Archived. You can read and quote it.").waitFor();
  assert.equal(await page.getByLabel("Message to Checkout").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Send to Checkout" }).count(), 0);
  await press("Quote in my reply");
  await until(() => page.evaluate(() => window.draft()), /^Keep the first line.[\s\S]+Delivery by Friday/);
});
