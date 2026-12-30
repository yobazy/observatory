// "Compare these two": which two it takes, and what happens on the board.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToCompare, candidates, singles, which } from "../src/nebula/comparison.ts";
import { empty, keysOf } from "../src/nebula/openBoard.ts";
import { drawn, openPage, src, until } from "./support/page.mjs";

const NOW = 1_000_000_000;
const site = (n, name) => ({ id: "site-" + n + "-" + name, kind: "site", title: name, url: `https://${name}.example/`, source: { n, at: NOW / 1000 - (100 - n) * 60 } });
const pics = (n, ...paths) => ({ id: "images-" + n, kind: "picture", title: "Compare", paths, captions: paths.map((p) => "Shot " + p), source: { n, at: NOW / 1000 } });
const of = (works, board = empty()) => candidates(works, board, "u");
const names = (got) => got.pair.map((c) => c.work.title);

test("only a plain ask to compare two is one", () => {
  for (const yes of ["Compare these two", "compare the last two.", "Please compare both side by side", "Can you compare them?", "compare these two mockups"]) assert.ok(asksToCompare(yes), yes);
  for (const no of ["Compare these two and keep the cheaper one", "Don't compare these two", "compare prices", "How do they compare?"]) assert.ok(!asksToCompare(no), no);
});

test("the last two of the chat, older first, each with its reason", () => {
  const got = which(of([site(90, "new"), site(40, "old"), site(10, "first")]), [], NOW);
  assert.deepEqual(names(got), ["old", "new"]);
  assert.deepEqual(got.why, ["The site before it, 1h ago", "Newest site in this chat, 10m ago"]);
  // Two pictures of one reply are two things.
  assert.deepEqual(names(which(of([pics(5, "a.png", "b.png"), site(4, "old")]), [], NOW)), ["Shot a.png", "Shot b.png"]);
});

test("more than two it could be, and it asks", () => {
  const three = which(of([site(9, "a"), site(9, "b"), site(9, "c")]), []);
  assert.equal(three.ask.length, 3);
  assert.deepEqual(three.start, []);
  const half = which(of([site(9, "a"), site(8, "b"), site(8, "c")]), []);
  assert.deepEqual([half.start, half.ask.length], [["site/" + keysOf(site(9, "a"), "u")[0].slice(5)], 3]);
  assert.ok(which(of([site(9, "a")]), []).none);
  assert.ok(which([], []).none);
});

test("what you picked on the board comes first", () => {
  const all = of([site(9, "a"), site(8, "b"), site(7, "c")]);
  const by = (name) => all.find((c) => c.work.title === name);
  assert.deepEqual(names(which(all, [by("c"), by("b")])), ["c", "b"]);
  assert.deepEqual(names(which(all, [by("c")])), ["c", "a"]);
  assert.equal(which(all, [by("a"), by("b"), by("c")]).ask.length, 3);
});

test("a picture on the board in its sheet counts as there", () => {
  const sheet = pics(3, "a.png", "b.png");
  const board = { ...empty(), at: { "u/images-3": { x: 0, y: 0, w: 10, h: 10 } } };
  assert.deepEqual(of([sheet], board).map((c) => [c.key, c.on]), [["u/images-3-0", "u/images-3"], ["u/images-3-1", "u/images-3"]]);
  assert.equal(singles(site(1, "a")).length, 1);
});

const PAGE = `
import "${src}styles.css";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import { FluidStage, useFeed } from "${src}components/FluidStage.tsx";
import { getState, setState } from "${src}nebula/store.ts";
const make=(id,name)=>({id,name,kind:"claude",role:"worker",worktree_id:"w-"+id,archived:false,session_id:"s-"+id,alive:true,status:"finished",status_changed_at:100,recent_prompts:[]});
setState({agents:{a:make("a","Homepage"),b:make("b","Checkout")},view:"sessions",worktrees:{"w-a":{id:"w-a",project_id:"p",path:"/shop/a",is_main:true},"w-b":{id:"w-b",project_id:"p",path:"/shop/b"}},projects:{p:{id:"p",name:"Shop",repo_path:"/shop"}},
 prefs:{workspaces:[{id:"Page",name:"Page",machine:null,repo:"/shop",at:1,threads:["a","b"],plan:[]}]}});
const said={a:[["you","Show me two"],["claude","First: https://photo.example/"],["claude","Second: https://split.example/"]],b:[["claude","Ready."]]};
const read=(id)=>said[id].map(([kind,text],n)=>({n,kind,text,at:n+1,steps:[]}));
const plans={after:new Map(),named:{}}, changes=new Map();
function Chat({id}){
  const agent=getState().agents[id];
  const entries=useMemo(()=>read(id),[id,said[id].length]);
  const where=useMemo(()=>({from:id,root:"/shop",prUrl:null,turnEndedAt:null}),[id]);
  useFeed(true,{agent,root:"/shop",entries,plans,changes,draft:"",where});
  return <p>Chat with {agent.name}</p>;
}
const root=createRoot(document.getElementById("root"));
let at="a";
window.go=(id)=>{at=id;root.render(<div style={{position:"relative",width:1300,height:700}}><FluidStage on><Chat key={id} id={id}/></FluidStage></div>)};
window.say=(kind,text)=>{said[at].push([kind,text]);window.go(at)};
window.go("a");`;

const item = (page, name) => page.locator(".fo-item:not(.fo-ghost)", { has: page.locator(".fo-open", { hasText: name }) });
const spots = (page) => page.locator(".fo-item:not(.fo-ghost)").evaluateAll((all) => Object.fromEntries(all.map((el) => [el.dataset.key, el.style.transform + el.style.width])));
const plane = (page) => page.locator(".fo-plane").evaluate((el) => el.style.transform);
const press = (page, name) => page.locator(".fc-says").getByRole("button", { name, exact: true }).click();
async function away(page, name) {
  await item(page, name).hover();
  await item(page, name).getByRole("button", { name: "Put away" }).click();
  await until(() => item(page, name).count(), 0);
}

test("one is there and stays put, the other is outlined, then added or not", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(item(page, "split.example"));
  await away(page, "split.example");
  const [lay, view] = [await spots(page), await plane(page)];
  await page.evaluate(() => window.say("you", "Compare these two"));
  await ready(page.locator(".fo-ghost"));
  assert.match(await page.locator(".fc-says").innerText(), /A photo\.example · The site before it.*On your board, and stays put\s+B split\.example · Newest site in this chat/s);
  assert.deepEqual([await spots(page), await plane(page)], [lay, view]);

  // Looking at both adds nothing, and goes back to the board as it was.
  await press(page, "See side by side");
  await ready(page.locator(".fc-larger"));
  assert.equal(await page.locator(".fc-sides > section").count(), 2);
  await page.keyboard.press("Escape");
  await until(() => page.locator(".fc-larger").count(), 0);
  assert.deepEqual([await spots(page), await plane(page), await page.locator(".fo-ghost").count()], [lay, view, 1]);

  await press(page, "Dismiss");
  await until(() => page.locator(".fo-ghost").count(), 0);
  await press(page, "Undo");
  await until(() => page.locator(".fo-ghost").count(), 1);
  await press(page, "Add B");
  await ready(item(page, "split.example"));
  const now = await spots(page);
  for (const [key, at] of Object.entries(lay)) assert.equal(now[key], at);
  assert.equal(await plane(page), view);
  await press(page, "Undo");
  await until(() => item(page, "split.example").count(), 0);
  assert.deepEqual([await spots(page), await page.locator(".fo-ghost").count()], [lay, 1]);

  // Added again, the pair can be opened from the second, in another thread too.
  await press(page, "Add B");
  await page.evaluate(() => window.go("b"));
  await page.locator(".fo-pair", { hasText: "Compare with photo.example" }).click();
  await ready(page.locator(".fc-larger"));
  await page.getByRole("button", { name: "Back to the board" }).click();
  await until(() => page.locator(".fc-larger").count(), 0);
});

test("with no room in view, a marker at the edge goes there and back", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(item(page, "split.example"));
  await away(page, "split.example");
  await away(page, "photo.example");
  // Close in on one thing, so nothing else fits beside it.
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Closer" }).click();
  await drawn(page);
  const small = await page.locator(".fo-field").boundingBox();
  await page.evaluate(() => { document.querySelector("#root > div").style.height = "330px"; });
  await until(async () => (await page.locator(".fo-field").boundingBox()).height < small.height, true);
  const view = await plane(page);
  await page.evaluate(() => window.say("you", "Compare the last two"));
  const edge = page.locator(".fc-edge");
  await ready(edge);
  assert.match(await edge.innerText(), /to compare/);
  assert.equal(await plane(page), view);
  await edge.click();
  await until(() => edge.count(), 0);
  await page.getByRole("button", { name: "Back to where I was" }).click();
  await until(() => plane(page), view);
  await press(page, "Add both");
  await until(() => page.locator(".fo-ghost").count(), 0);
  assert.equal(await item(page, "photo.example").count() + await item(page, "split.example").count(), 2);
});

test("three in one reply, and it asks which; two picked on the board are taken as they are", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(item(page, "split.example"));
  await page.evaluate(() => window.say("claude", "https://x.example/ https://y.example/ https://z.example/"));
  await until(() => item(page, "x.example").count(), 1);
  const lay = await spots(page);
  await page.evaluate(() => window.say("you", "Compare these two"));
  await ready(page.locator(".fc-options"));
  assert.equal(await page.locator(".fc-options button").count(), 3);
  await page.locator(".fc-options button", { hasText: "x.example" }).click();
  await page.locator(".fc-options button", { hasText: "z.example" }).click();
  await until(() => page.locator(".fo-ghost").count(), 1);
  assert.deepEqual(await spots(page), lay);
  await press(page, "Dismiss");

  for (const name of ["photo.example", "split.example"]) {
    await item(page, name).hover();
    await item(page, name).getByRole("button", { name: "Compare", exact: true }).click();
  }
  await ready(page.locator(".fc-says", { hasText: "You picked this" }));
  assert.equal(await page.locator(".fo-ghost").count(), 0);
  assert.deepEqual(await spots(page), lay);
});
