// The open board beside a chat: a thing's spot is its own until you move it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { arriving, edgeOf, empty, fit, place, putAway, readBoard, settle, speaksOf, tidy, viewOf, zoom } from "../src/nebula/openBoard.ts";
import { openPage, pause, src, still, until } from "./support/page.mjs";

const want = (key, w = 200, h = 160) => ({ key, w, h });
const clash = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("what arrives never moves or covers what's there, however full the view is", () => {
  let board = settle(empty(), Array.from({ length: 9 }, (_, i) => want("k" + i, 140 + i * 30, 120 + (i % 3) * 60)));
  const view = viewOf(fit(Object.values(board.at), { w: 800, h: 600 }), { w: 800, h: 600 });
  for (let i = 0; i < 25; i++) {
    const next = settle(board, [want("new" + i)], { x: 0, y: 0 }, view);
    for (const [key, spot] of Object.entries(board.at)) {
      assert.deepEqual(next.at[key], spot);
      assert.ok(!clash(next.at["new" + i], spot), "new" + i + " covers " + key);
    }
    board = next;
  }
  assert.equal(settle(board, [want("k1", 999, 999)]), board);
});

test("a free spot in view comes before a nearer one out of it", () => {
  const board = { ...empty(), at: { a: { x: -100, y: -80, w: 200, h: 160 } } };
  const view = { x: -120, y: -100, w: 800, h: 220 };
  assert.equal(edgeOf(settle(board, [want("b")], { x: 0, y: 0 }, view).at.b, view), null);
});

test("a clipped arrival gets a marker on the cut edge even while its contents are visible", () => {
  const view = { x: 0, y: 0, w: 700, h: 600 };
  const box = { x: -154, y: 260, w: 290, h: 153 };
  assert.equal(edgeOf(box, view), null);
  assert.equal(edgeOf(box, view, "whole"), "left");
  assert.equal(edgeOf({ ...box, x: 420, y: 0 }, view, "whole"), "right");
  assert.equal(edgeOf({ ...box, x: 0, y: -10 }, view, "whole"), "top");
  assert.equal(edgeOf({ ...box, x: 0, y: 450 }, view, "whole"), "bottom");
  assert.equal(edgeOf({ ...box, x: 0, y: 0 }, view, "whole"), null);
  assert.equal(edgeOf({ ...box, x: -100, w: 900 }, view, "whole"), null);
});

test("put away, pinned and tidied are yours", () => {
  let board = settle(empty(), [want("a"), want("b"), want("c")]);
  board = place(place(board, "a", { x: 3000, y: 20 }), "b", { x: -4000, pin: true });
  const neat = tidy(board, ["a", "b", "c"]);
  assert.deepEqual(neat.at.b, board.at.b);
  assert.ok(Math.abs(neat.at.a.x - neat.at.c.x) < 500);
  const less = putAway(board, "c");
  assert.deepEqual([less.at.c, less.away], [undefined, ["c"]]);
  assert.deepEqual(settle(less, [want("c")]).away, []);
});

test("a few things are drawn large, many still fit, and zooming holds the point under the pointer", () => {
  const size = { w: 900, h: 700 };
  assert.equal(fit([{ x: 0, y: 0, w: 200, h: 150 }], size).z, 1.3);
  const wide = [{ x: 0, y: 0, w: 200, h: 150 }, { x: 1500, y: 300, w: 200, h: 150 }];
  const cam = fit(wide, size);
  for (const b of wide) assert.equal(edgeOf(b, viewOf(cam, size)), null);
  const by = { x: 120, y: -60 };
  const under = (c) => [c.x + by.x / c.z, c.y + by.y / c.z].map((v) => Math.round(v * 1e6));
  assert.deepEqual(under(zoom(cam, 1.4, by)), under(cam));
});

test("a board that can't be read starts again, and bad spots go on their own", () => {
  for (const raw of [null, "", "no", "[]", "{}", '{"at":3}']) assert.deepEqual(readBoard(raw).at, {});
  const kept = readBoard('{"at":{"a":{"x":1,"y":2,"w":3,"h":4},"b":{"x":"1"}},"away":["c",4],"cam":{"x":0,"y":0,"z":90}}');
  assert.deepEqual([Object.keys(kept.at), kept.away, kept.cam.z], [["a"], ["c"], 1.4]);
});

test("a chat lays out its newest few once, waits for a turn being written, and respects what was put away", () => {
  const work = (kind, n, more) => ({ id: kind + "-" + n, kind, title: kind, source: { n }, ...more });
  const works = [work("picture", 9), work("reply", 9), ...[8, 7, 6, 5].map((n) => work("picture", n))];
  const ids = (r) => r.picks.map((w) => w.id);
  assert.deepEqual(ids(arriving(empty(), works, "a", 9, false)), ["picture-9", "picture-8", "picture-7"]);
  const busy = arriving(empty(), works, "a", 9, true);
  assert.deepEqual([ids(busy), busy.seen], [["picture-8", "picture-7", "picture-6"], 8]);
  const later = { ...empty(), seen: { a: 8 } };
  assert.deepEqual(ids(arriving(later, works, "a", 9, false)), ["picture-9"]);
  assert.deepEqual(ids(arriving({ ...later, away: ["a/picture-9"] }, works, "a", 9, false)), []);
});

test("what you say lights a thing by its whole name only", () => {
  assert.ok(speaksOf("Make the welcome film shorter.", "Welcome film"));
  assert.ok(!speaksOf("Make the welcome films shorter", "Welcome film"));
  assert.ok(!speaksOf("fix it now", "It"));
});

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { FluidDesk } from "${src}components/FluidDesk.tsx";
import { setState, getState } from "${src}nebula/store.ts";
const make=(id,name)=>({id,name,kind:"claude",role:"worker",worktree_id:"w",archived:false,session_id:"s-"+id,alive:true,status:"finished",status_changed_at:100,recent_prompts:[]});
const agents={a:make("a","Gallery page"),b:make("b","Welcome film")};
setState({agents,view:"sessions",worktrees:{w:{id:"w",project_id:"p",path:"/shop",is_main:true}},projects:{p:{id:"p",name:"Shop",repo_path:"/shop"}},
 prefs:{workspaces:[{id:"shop",name:"Summer",machine:null,repo:"/shop",at:1,threads:["a","b"],plan:[{id:"1",text:"Crop",done:true},{id:"2",text:"Ship",done:false}]}]}});
const say=(text,kind="claude")=>({n:entries.length,kind,text,steps:[]});
let entries=[]; entries=[say("Here we go")];
const list=(t)=>"~~~obs-checklist\\n"+t+"\\n[ ] One\\n~~~";
const root=createRoot(document.getElementById("root"));
const plans={after:new Map(),named:{}},changes=new Map();
const where={from:"a",root:"/shop",prUrl:null,turnEndedAt:null};
window.draw=(draft="")=>root.render(<div style={{position:"relative",height:700,width:1200}}><div className="fluid-stage" data-studio="left" style={{"--fs-work":"68%"}}><i hidden data-room=""/><FluidDesk where={where} agent={getState().agents.a} entries={entries} root="/shop" plans={plans} changes={changes} draft={draft}/><div className="fs-chat"><textarea data-composer aria-label="Reply"/></div></div></div>);
window.say=(t)=>{entries=[...entries,say(list(t))];window.draw()};
window.send=(text,reply)=>{entries=[...entries,say(text,"you")];if(reply)entries.push(say(list(reply)));window.draw()};
window.draw();`;

test("a mention lights a new item while typing, and sending clears just the previous turn's badges", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator(".fo-item").first());
  const card = (name) => page.locator(".fo-item", { hasText: name });
  const badges = () => page.locator(".fo-new").count();
  const flag = () => card("Launch checks").getAttribute("data-flag");
  await page.evaluate(() => window.say("Launch checks"));
  await until(badges, 1);
  // Half visible, as on a crowded board. The marker should still name it.
  await card("Launch checks").evaluate((el) => {
    const field = el.closest(".fo-field");
    const box = el.getBoundingClientRect(), view = field.getBoundingClientRect();
    field.dispatchEvent(new WheelEvent("wheel", {
      deltaX: box.left + box.width / 2 - view.left, deltaY: box.top + box.height / 2 - view.top - view.height / 2,
    }));
  });
  const marker = page.locator('.fo-edge[data-edge="left"]');
  await until(() => marker.allTextContents(), ["← New · Launch checks"]);
  await page.evaluate(() => window.draw("Back to the launch checks."));
  await until(flag, "lit");
  assert.equal(await badges(), 1);
  assert.equal(await marker.getAttribute("data-lit"), "true");
  await page.evaluate(() => window.draw(""));
  await until(flag, "new");
  // One read can bring both the sent message and work from its reply.
  await page.evaluate(() => window.send("Back to the launch checks.", "Booking form"));
  await until(() => card("Booking form").locator(".fo-new").count(), 1);
  assert.equal(await badges(), 1);
  assert.equal(await flag(), "lit");
  assert.match(await marker.innerText(), /^← Launch checks/);
  await page.evaluate(() => window.send("Back to the launch checks."));
  await until(badges, 0);
  assert.equal(await flag(), "lit");
  await page.evaluate(() => window.send("All done."));
  await until(flag, null);
});

test("chat adds to the board without moving it, what you moved survives a reload, and undo brings a thing back", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const card = (name) => page.locator(".fo-item", { hasText: name });
  const at = (name) => card(name).evaluate((el) => el.style.transform);
  const plane = () => page.locator(".fo-plane").evaluate((el) => el.style.transform);
  const drag = async (name, dx, dy) => {
    const b = await card(name).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 6 });
    await page.mouse.up();
  };
  await ready(card("Welcome film"));
  const reply = page.getByLabel("Reply");
  await reply.fill("Half a thought");
  const start = await at("Welcome film");
  await drag("Welcome film", 60, 90);
  const moved = await at("Welcome film");
  assert.notEqual(moved, start);
  // Moved, not opened.
  assert.equal(await page.locator(".fs-front").count(), 0);
  const view = await plane();
  await reply.focus();
  for (const name of ["First list", "Second list", "Third list"]) await page.evaluate((n) => window.say(n), name);
  await until(() => page.locator(".fo-new").count(), 3);
  assert.equal(await at("Welcome film"), moved);
  assert.equal(await plane(), view);
  assert.equal(await reply.evaluate((el) => el === document.activeElement && el.value), "Half a thought");

  // Named in the draft: it's lit where it lies.
  await page.evaluate(() => window.draw("make the welcome film shorter"));
  await until(() => card("Welcome film").getAttribute("data-flag"), "lit");
  assert.equal(await at("Welcome film"), moved);

  await card("Second list").hover();
  await card("Second list").getByRole("button", { name: "Put away" }).click();
  await until(() => card("Second list").count(), 0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await until(() => card("Second list").count(), 1);

  // Pinned, it stays put under a drag.
  await card("Gallery page").hover();
  await card("Gallery page").getByRole("button", { name: "Pin", exact: true }).click();
  const pinned = await at("Gallery page");
  await drag("Gallery page", 80, 0);
  assert.equal(await at("Gallery page"), pinned);

  await page.waitForTimeout(350);
  await page.reload();
  await ready(card("Welcome film"));
  assert.equal(await at("Welcome film"), moved);
});

test("something new out of view has a marker that goes there, and back to where you were", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator(".fo-item").first());
  // Close in on one thing, so there's no room in view.
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Closer" }).click();
  await still(page);
  const plane = () => page.locator(".fo-plane").evaluate((el) => el.style.transform);
  const view = await plane();
  for (let i = 1; i <= 9; i++) {
    await page.evaluate((n) => window.say(n), "List number " + i);
    await until(() => page.locator(".fo-item", { hasText: "List number " + i }).count(), 1);
  }
  const marker = page.locator(".fo-edge").first();
  await marker.waitFor();
  assert.match(await marker.innerText(), /New · /);
  assert.equal(await plane(), view);
  await marker.click();
  await until(async () => (await plane()) !== view, true);
  await page.getByRole("button", { name: "Back to where I was" }).click();
  await until(plane, view);
});

test("a working thread's step is read only while you can see it on the board", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE.replace('b:make("b","Welcome film")', 'b:{...make("b","Welcome film"),status:"running"}'), {
    swap: { "/components/FluidDoing.tsx": (s) => s.replace("await endOf(agent)", "await ((window.reads = (window.reads ?? 0) + 1), endOf(agent))") },
  });
  const reads = () => page.evaluate(() => window.reads ?? 0);
  // Two rounds of reads: it's in view, so it goes on.
  await ready(page.locator(".fluid-doing").first());
  await until(async () => (await reads()) >= 2, true);
  // Out of view, whole rounds go by with none.
  const board = page.getByRole("group", { name: "Board" });
  await board.focus();
  for (let i = 0; i < 16; i++) await board.press("ArrowRight");
  await pause(page, 300);
  await page.evaluate(() => { window.reads = 0; });
  await pause(page, 5500);
  assert.equal(await reads(), 0);
  for (let i = 0; i < 16; i++) await board.press("ArrowLeft");
  await until(async () => (await reads()) >= 1, true);
});
