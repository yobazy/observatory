import assert from "node:assert/strict";
import { test } from "node:test";
import { drawn, openPage, src, until } from "./support/page.mjs";

// The stage with a stand-in for the conversation, made again for each thread
// as the cards are, over the real work panel.
const PAGE = `
import "${src}styles.css";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import { FluidStage, useFeed } from "${src}components/FluidStage.tsx";
import { getState, setState } from "${src}nebula/store.ts";
import { draftFor } from "${src}nebula/drafts.ts";
const make=(id,name)=>({id,name,kind:"claude",role:"worker",worktree_id:"w-"+id,archived:false,session_id:"s-"+id,alive:true,status:"finished",status_changed_at:100,recent_prompts:[]});
const agents={a:make("a","Gallery"),b:make("b","Checkout"),c:make("c","Film")};
const ws=(id,threads)=>({id,name:id,machine:null,repo:"/shop",at:1,threads,plan:[]});
const tree=(id)=>({id:"w-"+id,project_id:"p",path:"/shop/"+id,is_main:id==="a"});
setState({agents,view:"sessions",worktrees:{"w-a":tree("a"),"w-b":tree("b"),"w-c":tree("c")},projects:{p:{id:"p",name:"Shop",repo_path:"/shop"}},
 prefs:{workspaces:[ws("Page",["a","b"]),ws("Launch",["c"])]}});
const list=(done)=>"~~~obs-checklist\\nBefore launch\\n["+(done?"x":" ")+"] Crop the photo\\n[ ] Check the phone\\n~~~";
const said={a:[list(false)],b:["~~~obs-checklist\\nDelivery\\n[ ] Ask about Friday\\n~~~"],c:["Ready."]};
window.read=(id)=>said[id].map((text,n)=>({n,kind:"claude",text,at:n,steps:[]}));
const plans={after:new Map(),named:{}}, changes=new Map();
function Chat({id}){
  const agent=getState().agents[id];
  const entries=useMemo(()=>window.empty?[]:window.read(id),[id,window.empty]);
  const where=useMemo(()=>({from:id,root:"/shop",prUrl:null,turnEndedAt:null}),[id]);
  useFeed(true,{agent,root:"/shop",entries,plans,changes,draft:"",where});
  return <p>Chat with {agent.name}</p>;
}
const root=createRoot(document.getElementById("root"));
let on=true;
window.go=(id,empty=false)=>{window.empty=empty;root.render(<div style={{position:"relative",width:1100,height:700}}><FluidStage on={on}><Chat key={id} id={id}/></FluidStage></div>)};
window.tick=()=>{said.a.push(list(true))};
window.draft=draftFor;
window.go("a");`;
const swap = {
  "/reader/useTranscript.ts": (s) => s.replace(/(export function useTranscriptRead.*?\{\n)/,
    '$1 return { t:{entries:useMemo(()=>window.read(agent.id),[window.read(agent.id).length])},retry(){} };\n').replace('import { useCallback,', 'import { useMemo, useCallback,'),
};

const card = (page, name) => page.locator(".fo-item", { hasText: name });
const spots = (page) => page.locator(".fo-item").evaluateAll((all) => Object.fromEntries(all.map((el) => [el.dataset.key, el.style.transform + el.style.width])));
const plane = (page) => page.locator(".fo-plane").evaluate((el) => el.style.transform);

test("another thread of the workspace changes the conversation and leaves the board and what's open", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { swap });
  const front = () => page.locator(".fs-label").innerText().then((s) => s.split("\n").join(" "));
  const same = () => page.evaluate(() => window.up === document.querySelector(".fs-material"));
  await ready(card(page, "Before launch"));
  // Nothing is in front until you open it.
  assert.equal(await page.locator(".fs-front").count(), 0);
  await card(page, "Before launch").locator(".fo-open").click();
  assert.equal(await front(), "Interactive Before launch Live Close");
  await page.evaluate(() => (window.up = document.querySelector(".fs-material")));
  const [lay, view] = [await spots(page), await plane(page)];

  // As the app does it: nothing of the next thread has been read at first.
  await page.evaluate(() => window.go("b", true));
  await page.getByText("Chat with Checkout").waitFor();
  assert.equal(await front(), "Interactive Gallery Before launch Live Close");
  await page.evaluate(() => window.go("b"));
  await drawn(page);
  assert.equal(await same(), true);
  // Its own list joined the board, and nothing there moved for it.
  await until(() => card(page, "Delivery").count(), 1);
  const now = await spots(page);
  for (const [key, at] of Object.entries(lay)) assert.equal(now[key], at);
  assert.equal(await plane(page), view);
  // The other thread's list isn't answered into this conversation.
  assert.equal(await page.locator(".fs-material input:not(:disabled), .fs-material button.rb-tick").count(), 0);
  await page.getByRole("button", { name: "Discuss", exact: true }).click();
  await until(() => page.evaluate(() => window.draft("b")), "About “Before launch” from “Gallery”, ");
  assert.equal(await page.evaluate(() => window.draft("a")), "");

  // Its thread goes on, and so does the list in front.
  await page.evaluate(() => (window.tick(), window.go("b")));
  await page.evaluate(() => window.go("b", true));
  await until(() => page.locator(".rb-count").innerText(), "1 of 2 done");
  assert.equal(await same(), true);

  // Back in that thread, it's live again and still the same one.
  await page.evaluate(() => window.go("a", true));
  await page.evaluate(() => window.go("a"));
  await until(front, /^Interactive Before launch Live, updated .+ Close$/);
  assert.equal(await same(), true);
  assert.equal(await card(page, "Before launch").count(), 1);
});

test("a workspace is as you left it when you come back, open or closed", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { swap });
  const front = () => page.locator(".fs-label").innerText().then((s) => s.split("\n").join(" "));
  await ready(card(page, "Before launch"));
  await card(page, "Before launch").locator(".fo-open").click();
  await page.evaluate(() => window.go("c"));
  await until(() => page.locator(".fs-front:not([data-ghost])").count(), 0);
  await page.evaluate(() => window.go("b"));
  await until(front, "Interactive Gallery Before launch Live Close");
  // Closed from here, it stays closed in the thread it's from.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close", exact: true }).click().catch(() => {});
  await until(() => page.locator(".fs-front:not([data-ghost])").count(), 0);
  await page.evaluate(() => window.go("a"));
  await page.getByText("Chat with Gallery").waitFor();
  await drawn(page);
  assert.equal(await page.locator(".fs-front:not([data-ghost])").count(), 0);
});

test("notes kept by thread come together in the workspace, once", { timeout: 90000 }, async (t) => {
  const note = "observatory.fluidDesk.";
  const { page, ready } = await openPage(t, PAGE, {
    swap,
    before: [() => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("observatory.fluidDesk.a:s-a.note", "From the gallery");
      localStorage.setItem("observatory.fluidDesk.b:s-b.note", "From checkout");
    }],
  });
  await ready(page.locator(".fo-item").first());
  const kept = () => page.evaluate((k) => ["workspace:Page", "a:s-a", "b:s-b"].map((s) => localStorage.getItem(k + s + ".note")), note);
  assert.deepEqual(await kept(), ["From the gallery\n\nFrom checkout", null, null]);
  await page.reload();
  await ready(page.locator(".fo-item").first());
  assert.deepEqual(await kept(), ["From the gallery\n\nFrom checkout", null, null]);
});

test("the work's controls sit in the workspace bar, and in a row of their own without one", { timeout: 90000 }, async (t) => {
  const barred = PAGE.replace('import { FluidStage,', `import { WorkspaceBar } from "${src}components/WorkspaceBar.tsx";\nimport { FluidStage,`)
    .replace('<FluidStage on={on}>', '{window.bar&&<WorkspaceBar agent={getState().agents[id]} canRead/>}<div style={{position:"relative",height:600}}><FluidStage on={on}>').replace('</FluidStage>', '</FluidStage></div>');
  const { page, ready } = await openPage(t, barred, { swap });
  await ready(page.locator(".fluid-stage > .flow-band"));
  await page.evaluate(() => { localStorage.setItem("observatory.homeLayout", "fluid"); });
  await page.reload();
  await ready(page.locator(".fluid-stage > .flow-band"));
  await page.evaluate(() => { window.bar = true; window.go("a"); });
  await ready(page.locator(".ws-bar .flow-band"));
  assert.equal(await page.locator(".flow-band").count(), 1);
  // Still the same controls: Ideas opens over the conversation.
  await page.locator(".ws-bar").getByRole("button", { name: "Ideas", exact: true }).click();
  await ready(page.locator(".flow-panel"));
  await page.evaluate(() => window.go("b"));
  await ready(page.locator(".ws-bar .flow-band"));
  // Where the thread is: its project, then its workspace.
  assert.deepEqual(await page.locator(".ws-bar-name:not(.is-back, .is-board), .ws-bar-in").allInnerTexts(), ["Shop", "/", "Page"]);
});

test("over the work, dropped files and the keys mean what they do over the conversation", { timeout: 90000 }, async (t) => {
  const code = PAGE
    .replace("import { useMemo }", "import { useMemo, useRef }")
    .replace('window.go("a");', 'import { dropFiles } from "${src}nebula/dropfiles.ts";import { useReaderKeys } from "${src}components/reader/useReaderKeys.ts";window.drop=dropFiles;window.found=0;window.go("a");'.replaceAll("${src}", src))
    .replace("return <p>Chat with {agent.name}</p>;", `const reader=useRef(null),box=useRef(null),none=()=>{};
  useReaderKeys({agent,reader,scroller:useRef(null),box,finder:useRef(null),closeFind:none,leaveEnd:none,sheetOpen:false,folded:false,waiting:false,find:()=>{window.found++},unfold:none,unfoldAll:none,toBottom:none,send:none,goNext:none});
  return <div ref={reader} className="reader"><p>Chat with {agent.name}</p><textarea ref={box} aria-label="Reply"/></div>;`)
    .replace('<div style={{position:"relative",width:1100,height:700}}>', '<div data-drop-session={"a:"+id} style={{position:"relative",width:1100,height:700}}>');
  const { page, ready } = await openPage(t, code, { swap });
  await ready(page.locator(".fo-item").first());
  await page.evaluate(() => {
    const r = document.querySelector(".fs-desk").getBoundingClientRect();
    window.drop(r.left + r.width / 2, r.top + r.height / 2, ["/shop/mug.png"]);
  });
  await until(() => page.evaluate(() => window.draft("a").includes("/shop/mug.png")), true);

  await page.locator(".fs-desk button").first().focus();
  await page.keyboard.press("Meta+f");
  assert.equal(await page.evaluate(() => window.found), 1);
  await page.keyboard.type("hello");
  assert.equal(await page.getByLabel("Reply").inputValue(), "hello");
  // Notes have the keys to themselves, but Find still opens from them.
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.locator(".fs-notes textarea").click();
  await page.keyboard.type("mine");
  await page.keyboard.press("Meta+f");
  assert.equal(await page.evaluate(() => window.found), 2);
  assert.equal(await page.getByLabel("Reply").inputValue(), "hello");
});

test("an option picked from another thread's comparison says whose it is", { timeout: 90000 }, async (t) => {
  const code = PAGE.replace("a:[list(false)]", 'a:["~~~obs-compare\\nWhich crop\\nA Square ★\\n  Fits: phone\\nB Wide\\n  Fits: desk\\n~~~"]');
  const { page, ready } = await openPage(t, code, { swap });
  await ready(page.locator(".fo-item").first());
  await page.evaluate(() => window.go("b"));
  await card(page, "Which crop").locator(".fo-open").click();
  await page.locator(".fs-actions button", { hasText: "Square" }).click();
  await until(() => page.evaluate(() => window.draft("b")), "Use Square from “Gallery”.");
});
