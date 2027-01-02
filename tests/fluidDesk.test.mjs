import assert from "node:assert/strict";
import { test } from "node:test";
import { collectWork, initialWork, matchesWork } from "../src/nebula/fluidWork.ts";
import { readLook, proposedLook, standard, trialPrompt } from "../src/nebula/fluidLook.ts";
import { openPage, src, until } from "./support/page.mjs";

const plans = { after: new Map([["0:0", [{ content: "A step", status: "pending" }]]]), named: {} };
const entry = (n, kind, text) => ({ n, kind, text, at: n, steps: kind === "steps" ? [{}] : [] });
test("a plan survives a later question, pictures stay in order, and links have to be safe sites", () => {
  const list = collectWork(
    [
      entry(0, "steps", ""),
      entry(1, "claude", "Earlier reply"),
      entry(2, "you", "https://private.example"),
      entry(
        3,
        "claude",
        "~~~obs-shots\nOptions\nBefore: /tmp/a.png\nAfter: /tmp/b.png\n~~~\n\n[Open](https://example.org/page) https://me:secret@example.org/",
      ),
    ],
    plans,
    new Map(),
  );
  assert.equal(initialWork(list).kind, "picture");
  assert.deepEqual(list.find((w) => w.kind === "picture").paths, ["/tmp/a.png", "/tmp/b.png"]);
  assert.deepEqual(list.find((w) => w.kind === "picture").captions, ["Before", "After"]);
  assert.deepEqual(
    list.filter((w) => w.url).map((i) => i.url),
    ["https://example.org/page"],
  );
  assert.equal(list.find((w) => w.kind === "plan").tasks[0].content, "A step");
  assert.equal(initialWork(collectWork([entry(0, "steps", ""), entry(1, "you", "New question")], plans, new Map())).kind, "plan");
  assert.equal(initialWork([]), undefined);
});
test("films take a readable name from the file and keep the original paths in order", () => {
  const films = collectWork([
    entry(0, "claude", "Rendered /tmp/film/welcome-film.mp4"),
    entry(1, "claude", "Compare `/tmp/other/Launch_cut 2.MOV` and /tmp/other/final.webm"),
  ], plans, new Map()).filter((w) => w.kind === "movie");
  assert.deepEqual(films.map((w) => w.title), ["Launch cut 2 +1", "Welcome film"]);
  assert.deepEqual(films[0].paths, ["/tmp/other/Launch_cut 2.MOV", "/tmp/other/final.webm"]);
});
test("a trial accepts only bounded layout data in a response to this exact mark", () => {
  const id = "12345678-dead-beef";
  const prompt = trialPrompt("/tmp/a", "Wider work", false, false, id, standard);
  assert.deepEqual(proposedLook(prompt, id), standard);
  assert.equal(proposedLook(prompt, "00000000"), null);
  for (const raw of ["", "null", "[]", "42", "no", '{"work":50}']) assert.equal(readLook(raw), null);
  for (const patch of [{ work: 71 }, { text: 12 }, { work: "50" }, { text: 20.5 }, { side: "top" }, { shelf: "hide" }, { style: "display:none" }]) {
    assert.equal(readLook(JSON.stringify({ ...standard, ...patch })), null);
  }
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { FluidDesk } from "${src}components/FluidDesk.tsx";
import { setState } from "${src}nebula/store.ts";
import { draftFor } from "${src}nebula/drafts.ts";
import { requestTrial, currentLook } from "${src}components/FluidTrial.tsx";
const agent={id:"t1",session_id:"session",worktree_id:"wt",name:"Studio",kind:"claude",role:"worker",status:"running"};
setState({agents:{t1:agent},worktrees:{wt:{id:"wt",project_id:"p1",path:"/r",is_main:true}},projects:{p1:{id:"p1",repo_path:"/r",name:"Demo"}}});
const root=createRoot(document.getElementById("root"));
const lines=["~~~obs-checklist\\nPlan for today\\n[ ] Write tests\\n~~~","Later reply"];
window.draw=()=>root.render(<div className="fluid-stage" data-studio="left" style={{display:"flex",height:700,width:1100,"--fs-work":"56%"}}><FluidDesk where={{from:agent.id,root:"/r",prUrl:null,turnEndedAt:null}} agent={agent} entries={lines.map((text,n)=>({n,kind:"claude",text,steps:[]}))} root="/r" plans={{after:new Map()}} changes={new Map()} draft=""/></div>);
window.tryIt=()=>{requestTrial("t1","ticket-123");lines.push('Fluid trial ticket-123\\n{"work":50,"text":17,"side":"right","shelf":"compact"}');window.draw()};
window.progress=()=>{lines.push(lines[0].replace("[ ]","[x]"),"Another reply");window.draw()};
window.draft=()=>draftFor("t1");window.look=currentLook;window.draw();`;

test("put work away, edit the note, draft from it and revert a proposed layout", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  await ready(page.locator(".fs-desk"));
  await press("Notes");
  await page.locator(".fs-notes textarea").fill("Save this thought");
  await press("Add to reply");
  await until(() => page.evaluate(() => window.draft()), "Save this thought");
  await press("Plan");
  await ready(page.locator(".fs-page .rb-list"));
  await press("Put work aside");
  await press("Show Draft · Working notes");
  assert.equal(await page.locator(".fs-notes textarea").inputValue(), "Save this thought");
  await press("Close");
  await page.evaluate(() => window.tryIt());
  await press("Try suggested layout");
  await until(() => page.evaluate(() => window.look().side), "right");
  await press("Layout");
  await press("Undo layout");
  assert.deepEqual(await page.evaluate(() => window.look()), standard);
});

test("the original four preferences migrate and Home settings only accept known, bounded values", () => {
  assert.deepEqual(readLook('{"work":68,"text":16,"side":"left","shelf":"roomy"}'), standard);
  for (const patch of [{ motion: "fast" }, { header: "hide" }, { focus: "none" }, { art: 110 }, { art: -1 }, { art: "60" }]) {
    assert.equal(readLook(JSON.stringify({ ...standard, ...patch })), null);
  }
  const home = { ...standard, header: "quiet", motion: "flow", focus: "one", art: 85 };
  assert.deepEqual(proposedLook("Fluid trial abcd-1234\r\n" + JSON.stringify(home), "abcd-1234"), home);
});

test("an old pin follows explicit progress past the recent shelf, without changing the original conversation", () => {
  const original = "~~~obs-checklist\nRelease\n[ ] Build\n[ ] Ship\n~~~";
  const before = entry(1, "claude", original);
  const after = entry(2, "claude", "~~~obs-checklist\nRelease\n[ ] Ship\n[x] Build\n~~~");
  const old = collectWork([before], plans, new Map())[0];
  const later = Array.from({ length: 36 }, (_, i) => entry(i + 3, "claude", "All done!"));
  const works = collectWork([before, after, ...later], plans, new Map(), [1]);
  const list = works.find((w) => matchesWork(w, old.id));
  assert.equal(list.source, after);
  assert.equal(works.filter((w) => w.part).length, 1);
  assert.deepEqual(list.part.block.items.map((i) => i.state), ["open", "done"]);
  assert.equal(old.part.block.items[0].state, "open");
  assert.equal(before.text, original);
  const different = entry(3, "claude", original.replace("Build", "Test"));
  const unrelated = collectWork([before, different], plans, new Map());
  assert.equal(unrelated.filter((w) => w.part).length, 2);
  assert.equal(unrelated.find((w) => matchesWork(w, old.id)).source, before);
  const reopened = collectWork([before, after, entry(4, "claude", original)], plans, new Map());
  assert.equal(reopened.find((w) => matchesWork(w, old.id)).part.block.items[0].state, "open");
});

test("only a later matching plan or explicitly sent ticks mark work done", () => {
  const list = entry(0, "claude", "~~~obs-checklist\nRelease\n[ ] Build\n[ ] Ship\n[-] Tag\n~~~");
  const statuses = (entries, tasks = []) => {
    const plans = { after: new Map([["1:0", tasks]]), named: new Map() };
    return collectWork(entries, plans, new Map()).find((w) => w.part).part.block.items.map((i) => i.state);
  };
  const steps = entry(1,"steps","");
  const all = ["Build", "Ship", "Tag"].map((content) => ({content, status: "completed"}));
  const said = entry(2,"you","I've done these from “Release”:\n- Ship");
  assert.deepEqual(statuses([list, steps], all), ["done","done","skipped"]);
  assert.deepEqual(statuses([list, steps], all.slice(0,1)), ["open","open","skipped"]);
  assert.deepEqual(statuses([list, entry(1,"you","Build done"), said]), ["open","done","skipped"]);
  assert.deepEqual(statuses([said,list]), ["open","open","skipped"]);
  assert.deepEqual(statuses([steps,list], all), ["open","open","skipped"]);
});

test("an open checklist updates in place, on the board too, and stays updated on return", {timeout:90000}, async(t) => {
  const {page,ready}=await openPage(t,PAGE);
  const card=page.getByRole("button",{name:"Interactive · Plan for today"});
  await ready(card);
  assert.match(await card.innerText(),/0 of 1 done/);
  await card.click();
  await until(()=>page.locator(".rb-count").innerText(),"0 of 1 done");
  await page.evaluate(()=>window.progress());
  await until(()=>page.locator(".rb-count").innerText(),"1 of 1 done");
  await ready(page.getByText(/Updated from a later reply/));
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await until(()=>page.locator(".fs-front:not([data-ghost])").count(),0);
  // The newer list has the old one's spot; there aren't two.
  assert.equal(await card.count(),1);
  assert.match(await card.innerText(),/1 of 1 done/);
  await page.getByRole("button",{name:"Plan",exact:true}).click();
  await until(()=>page.locator(".rb-count").innerText(),"1 of 1 done");
  assert.equal(await page.evaluate(()=>window.draft()),"");
});
