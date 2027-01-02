import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, dropped, geometry, readPositions } from "../src/nebula/fluid.ts";
import { openPage, pause, src, still, until } from "./support/page.mjs";

test("a smaller window, overlapping drops and stale coordinates keep every object within reach", () => {
  assert.deepEqual(readPositions("no"), {});
  assert.deepEqual(readPositions('{"bad":{"x":0.5,"y":-1},"a":{"x":1,"y":0}}'), { a: { x: 1, y: 0 } });
  for (const width of [240, 303, 304, 420, 599, 600, 800, 1210]) {
    for (const height of [165, 290, 304, 380, 606]) {
      const g = geometry(width, height);
      for (let n = 1; n <= g.count; n++) {
        const ids = Array.from({ length: n }, (_, i) => "thread-" + i);
        for (const xy of [null, 0, .2, .5, .7, 1]) {
          const saved = xy == null ? {} : Object.fromEntries(ids.map((id) => [id, { x: xy, y: xy }]));
          const placed = arrange(g, ids, saved, ids.at(-1));
          for (const [i, p] of placed.entries()) {
            assert.ok(p.x >= 0 && p.y >= 0 && p.x + g.w <= width && p.y + g.h <= height);
            // Short of room they may lap over each other's edges, never cover one.
            for (const q of placed.slice(0, i)) {
              assert.ok(Math.abs(p.x - q.x) >= g.w * .4 - 1 || Math.abs(p.y - q.y) >= g.h * .4 - 1, JSON.stringify({ g, placed }));
            }
          }
        }
      }
    }
  }
});

const names = (n) => Array.from({ length: n }, (_, i) => "t" + i);
const apart = (g, placed) => placed.every((p, i) => placed.slice(0, i).every((q) => Math.abs(p.x - q.x) >= g.w - 1 || Math.abs(p.y - q.y) >= g.h - 1));
/** Drops all over the board, the same ones every run. */
function* drops(g, ids, n) {
  let seed = 1;
  const next = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) yield { id: ids[i % ids.length], at: { x: next() * (g.width - g.w), y: next() * (g.height - g.h) } };
}

test("a drop stays where you let go on any board, and the next drawing moves nothing", () => {
  for (const [width, height] of [[860, 420], [700, 380], [500, 420], [1100, 640]]) {
    const g = geometry(width, height);
    const ids = names(g.count);
    const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < 1;
    let saved = {};
    for (const { id, at } of drops(g, ids, 300)) {
      const settled = arrange(g, ids, { ...saved, [id]: { x: at.x / (width - g.w), y: at.y / (height - g.h) } }, id);
      saved = dropped(g, ids, saved, id, at);
      const drawn = arrange(g, ids, readPositions(JSON.stringify(saved)));
      assert.ok(near(drawn[ids.indexOf(id)], at), JSON.stringify({ g, at, drawn }));
      drawn.forEach((p, i) => assert.ok(near(p, settled[i])));
    }
  }
});

test("threads only lap where a drop on that board left them, never on one with room", () => {
  // One set beside another by something else than a drop here.
  const wide = geometry(1210, 606);
  assert.ok(apart(wide, arrange(wide, ["f", "a", "b", "c", "d"], { f: { x: .5, y: .5 }, a: { x: .59, y: .5 } })));
  // One from the second screenful starts needing you and joins the first.
  const [first, second] = [names(5), names(10).slice(5)];
  let a = {}, b = {};
  const later = [...drops(wide, second, 301)].slice(1);
  let i = 0;
  for (const { id, at } of drops(wide, first, 300)) {
    a = dropped(wide, first, a, id, at);
    b = dropped(wide, second, b, later[i].id, later[i++].at);
    assert.ok(apart(wide, arrange(wide, [second[0], ...first.slice(0, 4)], { ...a, ...b })));
  }
  // The window made smaller, with room for all still.
  const [big, small] = [geometry(1600, 900), geometry(1100, 640)];
  let c = {};
  for (const { id, at } of drops(big, first, 300)) {
    c = dropped(big, first, c, id, at);
    assert.ok(apart(small, arrange(small, first, c)));
  }
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { Home } from "${src}components/Home.tsx";
import { WorkspaceView } from "${src}components/Workspace.tsx";
import { WorkspaceBar } from "${src}components/WorkspaceBar.tsx";
import { setState, useAppState } from "${src}nebula/store.ts";
const project = (id) => ({ id, name: id, repo_path: "/r/"+id, sort_order: 0 });
const agents = Object.fromEntries(Array.from({length: 9}, (_, i) => {
  const id = "a"+i;
  return [id, { id, worktree_id: "w", kind: "claude", status: i === 1 ? "needs_feedback" : "running",
    name: "Edit page "+i, archived: false, unseen: false, status_changed_at: i,
    session_id: id, recent_prompts: [], alive: true, role: "worker", sort_order: 0 }];
}));
setState({ loaded: true, view: "home", projects: { shop: project("shop"), tools: project("tools") },
  worktrees: { w: {id: "w", project_id: "shop", branch: "main", path: "/r/shop", is_main: true} },
  selectedProject: "shop", agents,
  prefs: { workspaces: [{ id: "launch", name: "Launch", machine: null, repo: "/r/shop", at: 42,
    threads: ["a1"], plan: [{id: "s", text: "Review edits"}], items: [{kind: "site", url: "https://example.org/"}] }] }
});
function Demo() {
  const s = useAppState();
  if (s.view === "workspace") return <WorkspaceView/>;
  if (s.view === "home") return <Home app={{}}/>;
  const a = s.agents[s.selectedSession.Agent];
  return <><h1>{a.name}</h1><WorkspaceBar agent={a} canRead={true}/></>;
}
createRoot(document.getElementById("root")).render(<div style={{height: "850px", display: "grid"}}><Demo /></div>);`;

// Shared styles keep the context menu pinned to the viewport.
const STYLED = `import "${src}styles.css";\n` + PAGE;

async function homeWithDefaults(t, effort = "high") {
  const code = STYLED + `\nimport { homeOut } from "${src}nebula/homeDesk.ts"; window.out = homeOut;`;
  const { page, ready } = await openPage(t, code, {
    before: [(value) => {
      window.claudeEffort = value;
      localStorage.setItem("observatory.taskDefaults", JSON.stringify({ shop: { kind: "codex", kindOver: "claude", at: 1 } }));
    }, effort],
    swap: {
      "/nebula/client.ts": (s) => s.replace('return invoke("read_settings");', 'return Promise.resolve({ codex_enabled: true, claude_model: "opus", claude_effort: window.claudeEffort });'),
      "/nebula/homeDesk.ts": (s) => s.replace("await startIn(how.projectId, how.text, how.how)", '{ agentId: null, note: "Queued" }'),
    },
  });
  // Match the demo height so scrolling the footer into view cannot close its menu.
  await page.setViewportSize({ width: 1280, height: 850 });
  const button = (name) => page.getByRole("button", { name });
  await ready(button(/^Model: Opus/));
  return { page, ready, button, box: page.locator(".home-box") };
}

test("choosing the default effort on Home overrides the written effort and keeps the written model", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  await ready(button("Effort: High effort"));
  await box.fill("Fix widgets in shop with Sonnet on low effort");
  await still(page);
  await button("Effort: Low effort").click();
  await page.getByRole("menuitemradio", { name: "High effort (default)" }).click();
  const footer = await page.locator(".home-run").innerText();
  await box.press("Enter");
  const launch = await page.evaluate(() => window.out.current[0].how.how.launch);
  assert.deepEqual(launch, { kind: "claude", model: "sonnet", effort: "high" });
  assert.match(footer, /Sonnet/);
  assert.match(footer, /High effort/);
});

test("choosing the default effort alone keeps the draft's agent when picking a project", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  await button("Fluid").click();
  await ready(button("Effort: High effort"));
  await box.fill("Fix widgets on low effort");
  await still(page);
  await button("Effort: Low effort").click();
  await page.getByRole("menuitemradio", { name: "High effort (default)" }).click();
  await page.locator(".home-pick").getByRole("button", { name: "shop" }).click();
  await ready(button("Project: shop"));
  await box.press("Enter");
  const sent = await page.evaluate(() => window.out.current[0].how);
  assert.deepEqual(sent.how.launch, { kind: "claude", effort: "high" });
  assert.equal(sent.used.kind, undefined);
  await box.fill("Another fix in shop");
  await ready(button("Agent: Codex"));
});

test("Home can reset an explicit default even when the agent supplies its own effort", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t, "default");
  await ready(button("Effort: Default effort"));
  const reset = button(/^Back to Opus/);
  assert.equal(await reset.count(), 0);
  await box.fill("Fix widgets on low effort");
  await still(page);
  await button("Effort: Low effort").click();
  await page.getByRole("menuitemradio", { name: "Default effort" }).click();
  await box.fill("Fix widgets");
  await page.locator(".home-pick").getByRole("button", { name: "shop" }).click();
  await ready(button("Project: shop"));
  await ready(button("Agent: Claude"));
  assert.equal(await reset.count(), 1);
  await reset.click();
  await ready(button("Agent: Codex"));
  await box.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.out.current[0].how.how.launch), { kind: "codex" });
});

test("resetting the model restores the project's usual agent on either side of Enter", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  const shop = page.locator(".home-pick").getByRole("button", { name: "shop" });
  for (const enterFirst of [true, false]) {
    await box.fill("Fix widgets");
    await ready(shop);
    await still(page);
    await button(/^Model: Opus/).click();
    await page.getByRole("menuitemradio", { name: /Sonnet/ }).first().click();
    await page.keyboard.press("Escape");
    await button(/^Back to Opus/).click();
    if (enterFirst) await box.press("Enter");
    await shop.click();
    if (!enterFirst) await box.press("Enter");
    await until(() => box.inputValue(), "");
    const sent = await page.evaluate(() => window.out.current[0].how);
    assert.deepEqual(sent.how.launch, { kind: "codex" });
    assert.equal(sent.used.kind, undefined);
  }
});

for (const field of ["model", "effort"]) {
  test(`picking only the ${field} lets an edit change the other field`, { timeout: 90000 }, async (t) => {
    const { page, ready, button, box } = await homeWithDefaults(t);
    await ready(button("Effort: High effort"));
    await box.fill("Fix widgets with Sonnet on low effort");
    await ready(button("Effort: Low effort"));
    await still(page);
    if (field === "model") {
      await button(/^Model: Sonnet/).click();
      await page.getByRole("menuitemradio", { name: /Fable/ }).first().click();
      await page.keyboard.press("Escape");
    } else {
      await button("Effort: Low effort").click();
      await page.getByRole("menuitemradio", { name: "High effort (default)" }).click();
    }
    await box.fill("Fix widgets in shop with Opus on medium effort");
    await ready(button("Project: shop"));
    await box.press("Enter");
    const sent = await page.evaluate(() => window.out.current[0].how);
    assert.deepEqual(sent.how.launch, field === "model"
      ? { kind: "claude", model: "fable", effort: "medium" }
      : { kind: "claude", model: "opus", effort: "high" });
    assert.equal(sent.used.kind, undefined);
  });
}

test("choosing the checked model on Home keeps it for this task in either send order", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  for (const enterFirst of [true, false]) {
    await ready(button(/^Model: Opus/));
    await still(page);
    await button(/^Model: Opus/).click();
    await page.getByRole("menuitemradio", { name: /Opus/, checked: true }).click();
    await box.fill("Fix widgets");
    if (enterFirst) await box.press("Enter");
    await page.locator(".home-pick").getByRole("button", { name: "shop" }).click();
    if (!enterFirst) await box.press("Enter");
    await until(() => box.inputValue(), "");
    const sent = await page.evaluate(() => window.out.current[0].how);
    assert.deepEqual(sent.how.launch, { kind: "claude", model: "opus" });
    assert.equal(sent.used.kind, undefined);
    await page.evaluate(() => window.out.go(window.out.current[0].id));
  }
  await box.fill("Another fix in shop");
  await ready(button("Agent: Codex"));
});

test("Home shows each project's fallback before picking a project can send the task", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  await button("Fluid").click();
  for (const enterFirst of [true, false]) {
    await box.fill("Fix widgets with Cursor");
    if (enterFirst) await box.press("Enter");
    const options = page.locator(".home-pick");
    await ready(options);
    assert.match(await options.innerText(), /Cursor isn't available/);
    assert.match(await options.innerText(), /tools · Claude/);
    await options.getByRole("button", { name: "shop · Codex" }).click();
    if (!enterFirst) {
      await ready(page.getByText("Cursor isn't on there, so it starts on Codex."));
      await box.press("Enter");
    }
    await until(() => box.inputValue(), "");
    assert.equal(await page.evaluate(() => window.out.current[0].how.how.launch.kind), "codex");
    await page.evaluate(() => window.out.go(window.out.current[0].id));
  }
});

test("an explicit agent choice is remembered whether Enter or the project came first", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  for (const [project, enterFirst] of [["tools", true], ["shop", false]]) {
    await page.evaluate(() => localStorage.removeItem("observatory.taskDefaults"));
    await ready(button("Agent: Claude"));
    await still(page);
    await button("Agent: Claude").click();
    await page.getByRole("menuitemradio", { name: "Codex" }).click();
    await box.fill("Fix widgets");
    if (enterFirst) await box.press("Enter");
    await page.locator(".home-pick").getByRole("button", { name: project }).click();
    if (!enterFirst) await box.press("Enter");
    await until(() => box.inputValue(), "");
    const sent = await page.evaluate(() => window.out.current[0]);
    assert.equal(sent.how.how.launch.kind, "codex");
    assert.equal(sent.how.used.kind, "codex");
    await page.evaluate(() => window.out.go(window.out.current[0].id));
    await box.fill("Another fix in " + project);
    await ready(button("Agent: Codex"));
    await box.fill("");
  }
});

test("a model and effort chosen on empty Home follow the draft into a project with a different usual agent", { timeout: 90000 }, async (t) => {
  const { page, ready, button, box } = await homeWithDefaults(t);
  await button("Fluid").click();
  await ready(button("Where it goes: Any project"));
  await button(/^Model: Opus/).click();
  await page.getByRole("menuitemradio", { name: /Sonnet/ }).first().click();
  await page.keyboard.press("Escape");
  await button("Effort: High effort").click();
  await page.getByRole("menuitemradio", { name: "Low effort" }).click();
  await box.fill("Fix widgets");
  await ready(page.locator(".home-pick"));
  await ready(button("Effort: Low effort"));
  await box.fill("Fix widgets in shop");
  await ready(button("Project: shop"));
  await box.press("Enter");
  const sent = await page.evaluate(() => window.out.current[0].how);
  assert.deepEqual(sent.how.launch, { kind: "claude", model: "sonnet", effort: "low" });
  assert.equal(sent.used.kind, undefined);
  await ready(button(/^Model: Opus/));
  await ready(button("Effort: High effort"));
  await box.fill("Another fix in shop");
  await ready(button("Agent: Codex"));
});

test("Fluid is optional, keeps the composer and opens the right thread, workspace and plan", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, STYLED);
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const box = page.locator(".home-box");
  const objects = page.locator(".fluid-object");
  await ready(box);
  assert.equal(await page.locator(".sky").count(), 1);
  await box.fill("Draft for the shop");
  await press("Fluid");
  await ready(objects.first());
  assert.equal(await box.inputValue(), "Draft for the shop");
  // All nine are on the board, five to a screenful.
  await until(() => objects.count(), 9);
  assert.match(await objects.first().innerText(), /Edit page 1/);
  const scroll = () => page.locator(".fluid-field").evaluate((el) => Math.round(el.scrollTop / el.clientHeight * 100));
  await press("Next objects");
  await until(scroll, 100);
  await press("Previous objects");
  await until(scroll, 0);
  await still(page);
  const obj = objects.nth(1);
  const before = await obj.boundingBox();
  const x = before.x + 40, y = before.y + 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 12, { steps: 6 });
  await page.mouse.up();
  await until(() => page.evaluate(() => !!localStorage.getItem("observatory.fluid.place.project-shop")), true);
  await still(page);
  assert.ok((await obj.boundingBox()).x > before.x + 55);
  await press("Classic");
  assert.equal(await box.inputValue(), "Draft for the shop");
  assert.equal(await objects.count(), 0);
  await press("Fluid");
  await still(page);
  assert.ok((await obj.boundingBox()).x > before.x + 55);
  await press("More board actions");
  await page.getByRole("menuitem", { name: "Reset positions" }).click();
  await until(() => page.evaluate(() => localStorage.getItem("observatory.fluid.place.project-shop")), null);
  await press("tools");
  await ready(page.getByText("No active threads here yet."));
  await press("shop");
  await page.locator(".fluid-scope select").selectOption("launch");
  await until(() => objects.count(), 2);
  await ready(objects.getByText("example.org"));
  await still(page);
  const field = await page.locator(".fluid-field").boundingBox();
  const handle = await objects.first().boundingBox();
  await page.mouse.move(handle.x + 50, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2);
  await page.mouse.up();
  await ready(page.getByRole("heading", { name: "Edit page 1" }));
  await press("‹ Fluid Home");
  await page.locator(".fluid-scope").getByRole("button", { name: "Open plan", exact: true }).click();
  await ready(page.locator(".ws-page .fluid-board"));
  await page.getByLabel("Add a step to the plan").fill("Second draft");
  await press("Classic");
  assert.equal(await page.getByLabel("Add a step to the plan").inputValue(), "Second draft");
  assert.equal(await objects.count(), 0);
  await page.reload();
  await ready(page.locator(".sky"));
});

test("Live design previews the open project, across a round trip, without committing until Keep", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, STYLED);
  await page.setViewportSize({ width: 1360, height: 900 });
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("observatory.fluidLook")));
  const objects = page.locator(".fluid-object");
  const quiet = page.locator('.fluid-home[data-quiet=true]');
  await press("Fluid");
  const box = page.locator(".home-box");
  await box.fill("Draft before preview");
  await press("Live design");
  await press("Try quieter Home & fluid opening");
  await ready(quiet);
  assert.equal(await saved(), null);
  await press("Compare");
  await ready(page.locator('.fluid-home[data-quiet=false] .fluid-view span'));
  assert.equal(await box.inputValue(), "Draft before preview");
  await press("Show preview");
  await still(page);
  await press("More board actions");
  await page.getByRole("menuitem", { name: /New task in this project/ }).click();
  assert.equal(await box.inputValue(), "Draft before preview");
  await objects.first().click();
  await press("‹ Fluid Home");
  await ready(quiet);
  await press("Revert");
  assert.equal(await saved(), null);
  await press("Live design");
  await press("One at a time");
  await until(() => page.locator(".fluid-screen").count(), 9);
  await press("Next objects");
  await press("Quiet header");
  await press("Keep");
  assert.equal((await saved()).focus, "one");
  await page.reload();
  await ready(quiet);
  await press("Live design");
  await press("Undo layout");
  await until(() => page.locator(".fluid-screen").count(), 2);
  await ready(page.locator('.fluid-home[data-quiet=false] .fluid-view span'));
});

test("a marked Home gets its own suggestion, then refines that preview in the same conversation", { timeout: 90000 }, async (t) => {
  const code = PAGE
    .replace("import { Home }", `import { MomentCard } from "${src}components/Moments.tsx";import { Home }`)
    .replace("<Demo />", "<Demo /><MomentCard/>");
  const { page, ready } = await openPage(t, code, { swap: {
    "/nebula/queue.ts": (s) => s.replace("export async function enqueue(", `
      export async function enqueue(a, text, opts) {
        const id = text.match(/Fluid trial ([a-f0-9-]+)/)[1];
        window.sent = [...(window.sent || []), {id:a.id, text}];
        const look = JSON.parse(text.split("Fluid trial " + id + "\\n")[1].split("\\n")[0]);
        const reply = { ...look, header:"quiet", art: window.sent.length === 1 ? 85 : 60 };
        window.answer = { kind:"claude", text:"Fluid trial " + id + "\\n" + JSON.stringify(reply) };
        return "sent";
      }
      async function unusedEnqueue(`),
    "/reader/useTranscript.ts": (s) => s.replace("export function useTranscript(agent: Agent): Transcript | null {",
      "export function useTranscript(agent: Agent): Transcript | null { if (agent.id === 'a1') return { entries: [window.answer] };"),
  }});
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  await press("Fluid");
  await page.locator(".home-box").fill("Still typing");
  await press("Live design");
  await press("Mark moment");
  const picker = page.getByLabel("Feedback thread");
  await ready(picker);
  await until(() => picker.inputValue(), "choose");
  await picker.selectOption("a1");
  await page.getByLabel("What did you notice").fill("Make the header quieter");
  await page.getByRole("button", { name: /Send to Edit page 1/ }).click();
  await press("Try suggested layout");
  await ready(page.locator(".fluid-home[data-quiet=true]"));
  await page.getByLabel("Refine this design").fill("Smaller artwork");
  await press("Send to Edit page 1");
  await press("Try suggested layout");
  const sent = await page.evaluate(() => window.sent);
  assert.deepEqual(sent.map((s) => s.id), ["a1", "a1"]);
  assert.match(sent[1].text, /"art":85/);
  assert.doesNotMatch(sent[1].text, /moment.json/);
  await press("Keep");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("observatory.fluidLook")).art), 60);
  assert.equal(await page.locator(".home-box").inputValue(), "Still typing");
});

test("Flow opens from the actual object and lands back on its artwork, respecting reduced motion", { timeout: 90000 }, async (t) => {
  const code = PAGE.replace("<h1>{a.name}</h1>", '<div className="fluid-stage" data-studio="left" style={{position:"static"}}><h1>{a.name}</h1></div>');
  const { page, ready } = await openPage(t, code, { before: [() => {
    const animate = Element.prototype.animate;
    window.flights = [];
    Element.prototype.animate = function (frames, timing) {
      if (this.matches(".fluid-stage, .fluid-art") && frames[0]?.transform?.includes("scale(")) window.flights.push(this.getAttribute("class"));
      return animate.call(this, frames, timing);
    };
  }] });
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  await press("Fluid");
  await press("Live design");
  await press("Try quieter Home & fluid opening");
  const item = page.locator(".fluid-object").first();
  await item.click();
  await until(() => page.evaluate(() => window.flights), ["fluid-stage"]);
  // Each goes as its own end is told, which can be a moment after it stops.
  await until(() => page.locator(".fluid-carried").count(), 0);
  await press("‹ Fluid Home");
  await until(() => page.evaluate(() => window.flights), ["fluid-stage", "fluid-art"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await item.click();
  await ready(page.getByRole("heading", { name: "Edit page 1" }));
  await press("‹ Fluid Home");
  await ready(item);
  await still(page);
  assert.deepEqual(await page.evaluate(() => window.flights), ["fluid-stage", "fluid-art"]);
});

test("Resume opens the project's working conversation and returns to that workspace", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator(".home-box"));
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  const resume = page.getByRole("button", { name: /Resume · Launch/ });
  await ready(resume);
  assert.match(await resume.innerText(), /Edit page 1/);
  await resume.click();
  await ready(page.getByRole("heading", { name: "Edit page 1" }));
  await page.getByRole("button", { name: "‹ Fluid Home" }).click();
  await until(() => page.locator(".fluid-scope select").inputValue(), "launch");
});

test("the board filters across pages and layouts without redirecting the draft", {timeout: 90000}, async (t) => {
  const code = STYLED.replace("i === 1 ?", "i < 7 ?").replace("function Demo()", `
    window.clearAsks = () => setState({ agents: Object.fromEntries(Object.entries(agents)
      .map(([id, a]) => [id, {...a, status:"running"}])) });
    function Demo()`);
  const { page, ready } = await openPage(t, code);
  await page.setViewportSize({ width: 730, height: 850 });
  const press = name => page.getByRole("button", { name, exact: true }).click();
  await press("Fluid");
  const objects = page.locator(".fluid-object");
  const pager = page.locator(".fluid-pager span");
  const draft = page.locator(".home-box");
  const filter = page.locator(".fluid-waiting");
  const header = page.locator(".fluid-scope");
  const oneRow = async () => {
    await still(page);
    const result = await header.evaluate(el => {
      const controls = [...el.querySelectorAll(".fluid-trail label, button")].map(b => b.getBoundingClientRect());
      const mid = controls.map(r => r.top + r.height / 2);
      return Math.max(...mid) - Math.min(...mid) < 2 && el.scrollWidth <= el.clientWidth;
    });
    assert.ok(result);
  };
  await ready(objects.first());
  await draft.fill("Keep this draft");
  await oneRow();
  await press("Next objects");
  await until(() => pager.innerText(), "6–9 of 9");
  await press("7 here need you");
  await until(() => pager.innerText(), "1–5 of 7");
  await press("Next objects");
  await until(() => pager.innerText(), "6–7 of 7");
  await press("List view");
  await until(() => objects.count(), 7);
  assert.equal(await pager.count(), 0);
  assert.ok((await objects.allInnerTexts()).every(s => s.includes("Needs you")));
  await press("List view");
  await filter.click();
  await until(() => pager.innerText(), "6–9 of 9");
  await page.getByLabel("Workspace", {exact:true}).selectOption("launch");
  await oneRow();
  await ready(header.getByText("New thread"));
  await filter.click();
  await until(() => objects.count(), 1);
  await filter.click();
  await until(() => objects.count(), 2);
  const browse = name => page.locator(".fluid-projects").getByRole("button", {name, exact:true}).click();
  await browse("tools");
  await ready(page.getByText("No active threads here yet."));
  await browse("shop");
  await ready(page.getByRole("button", {name:"Where it goes: Any project"}));
  assert.equal(await draft.inputValue(), "Keep this draft");
  await filter.click();
  await page.evaluate(() => window.clearAsks());
  await ready(page.getByText("Nothing needs you right now."));
  await filter.click();
  await until(() => objects.count(), 9);
  await page.getByLabel("Workspace", {exact:true}).selectOption("launch");
  await header.getByRole("button", {name:"Open plan"}).click();
  await ready(page.locator(".ws-page .fluid-board"));
  await oneRow();
  await press("List view");
  await until(() => objects.count(), 2);
});

test("Fluid Home fits one screen, and what needs you in another project opens from it", { timeout: 90000 }, async (t) => {
  const other = STYLED.replace(`createRoot(document`, `{
  const s = getState();
  setState({ worktrees: { ...s.worktrees, t: { id: "t", project_id: "tools", branch: "main", path: "/r/tools", is_main: true } },
    agents: { ...s.agents, far: { ...s.agents.a1, id: "far", session_id: "far", worktree_id: "t", name: "Sharpen the saw" } } });
}
createRoot(document`).replace("import { setState,", "import { getState, setState,");
  const { page, ready } = await openPage(t, other);
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  const now = page.getByRole("region", { name: "Across your projects" });
  const card = now.getByRole("button", { name: /Sharpen the saw/ });
  await ready(card);
  // The old Home isn't under it.
  assert.equal(await page.locator(".home-below").count(), 0);
  // Its parts slide in from a little lower.
  await still(page);
  assert.ok(await page.locator(".home-body").evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  await card.click();
  await ready(page.getByRole("heading", { name: "Sharpen the saw" }));
});

test("a long list of projects never stretches the board, and the box stays at the foot in any window", { timeout: 90000 }, async (t) => {
  const many = STYLED.replace("projects: { shop:", 'projects: { ...Object.fromEntries(Array.from({ length: 52 }, (_, i) => ["p" + i, project("p" + i)])), shop:')
    .replace('height: "850px"', 'height: "100vh"');
  const { page, ready } = await openPage(t, many);
  await page.setViewportSize({ width: 1512, height: 889 });
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  await ready(page.locator(".fluid-object").first());
  await still(page);
  const body = page.locator(".home-body");
  const over = () => body.evaluate((el) => el.scrollHeight - el.clientHeight);
  const boxInView = () => page.locator(".home-form").evaluate((el) => {
    const r = el.getBoundingClientRect(), b = el.closest(".home-body").getBoundingClientRect();
    return r.top >= b.top && r.bottom <= b.bottom + 1;
  });
  assert.ok((await over()) <= 1);
  assert.ok(await boxInView());
  // The projects past the edge are a scroll away in their own column.
  assert.ok(await page.locator(".fluid-projects").evaluate((el) => el.scrollHeight > el.clientHeight));
  // So are the threads past the first screenful, by wheel as well as the arrows.
  const field = await page.locator(".fluid-field").boundingBox();
  await page.mouse.move(field.x + field.width / 2, field.y + 4);
  await page.mouse.wheel(0, 2000);
  await until(() => page.locator(".fluid-pager span").innerText(), "6–9 of 9");
  // One moved down there stays on its own screenful.
  const last = page.locator(".fluid-screen").nth(1).locator(".fluid-object").nth(1);
  await still(page);
  const from = await last.boundingBox();
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + 110, from.y + 70, { steps: 6 });
  await page.mouse.up();
  await still(page);
  assert.ok(Math.abs((await last.boundingBox()).x - from.x - 70) < 3);
  // Too short for it all: the page scrolls, the box doesn't leave.
  await page.setViewportSize({ width: 1512, height: 480 });
  await until(async () => (await over()) > 20, true);
  await body.evaluate((el) => { el.scrollTop = 0; });
  assert.ok(await boxInView());
  await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  assert.ok(await boxInView());
});

test("only working threads in view are read for their step", { timeout: 90000 }, async (t) => {
  // Built once per page's code, so this one has its own.
  const { page, ready } = await openPage(t, STYLED + "\n// reads", {
    swap: { "/components/FluidDoing.tsx": (s) => s.replace("await endOf(agent)", "await ((window.reads ??= new Set()).add(agent.id), endOf(agent))") },
  });
  await page.setViewportSize({ width: 1512, height: 889 });
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  const working = (n) => page.locator(".fluid-screen").nth(n).locator(".fluid-object:has(.fluid-doing)")
    .evaluateAll((all) => all.map((el) => el.dataset.object.replace("thread-", "")).sort());
  const reads = () => page.evaluate(() => [...window.reads ?? []].sort());
  await ready(page.locator(".fluid-doing").first());
  await until(async () => (await reads()).length, 4);
  const [first, second] = [await working(0), await working(1)];
  assert.equal(second.length, 4);
  // Past the next round of reads.
  await pause(page, 2700);
  assert.deepEqual(await reads(), first);
  await page.getByRole("button", { name: "Next objects" }).click();
  await until(() => page.locator(".fluid-pager span").innerText(), "6–9 of 9");
  await still(page);
  await page.evaluate(() => window.reads.clear());
  await until(reads, second);
});

test("what's carried into a thread goes when you leave early, or its flight is cut short", { timeout: 90000 }, async (t) => {
  const code = PAGE.replace("<h1>{a.name}</h1>", '<div className="fluid-stage" data-studio="left" style={{position:"static"}}><h1>{a.name}</h1></div>');
  const { page, ready } = await openPage(t, code, { before: [() => {
    // Held in the air, so nothing here depends on how fast the machine is.
    const animate = Element.prototype.animate;
    window.held = [];
    Element.prototype.animate = function (frames, timing) {
      const run = animate.call(this, frames, timing);
      if (this.matches(".fluid-carried")) (run.pause(), window.held.push(run));
      return run;
    };
  }] });
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const carried = page.locator(".fluid-carried");
  await press("Fluid");
  const item = page.locator(".fluid-object").first();
  await ready(item);
  await item.click();
  await until(() => page.evaluate(() => window.held.length > 0), true);
  assert.ok((await carried.count()) > 0);
  // The name goes back with you: only what was on its way in has to be gone.
  await carried.evaluateAll((all) => all.forEach((el) => { el.dataset.in = ""; }));
  await press("‹ Fluid Home");
  await until(() => page.locator(".fluid-carried[data-in]").count(), 0);
  await page.evaluate(() => { window.held = []; });
  await item.click();
  await until(() => page.evaluate(() => window.held.length > 0), true);
  // Every one held, as they start: the first may be the name still on its way Home.
  await until(async () => {
    await page.evaluate(() => window.held.forEach((run) => run.cancel()));
    return carried.count();
  }, 0);
});

test("a thread dragged up on a short board follows the pointer and stays at the top", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, STYLED);
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  await ready(page.locator(".fluid-object").first());
  await still(page);
  // Low, at the left: up past the one over it.
  const field = await page.locator(".fluid-field").boundingBox();
  const boxes = await page.locator(".fluid-screen").first().locator(".fluid-object").evaluateAll((all) => all.map((el) => ({ id: el.dataset.object, y: el.getBoundingClientRect().y, x: el.getBoundingClientRect().x })));
  const low = boxes.filter((b) => b.y > field.y + field.height / 4).sort((a, b) => a.x - b.x)[0];
  const obj = page.locator(`[data-object="${low.id}"]`);
  const from = await obj.boundingBox();
  const x = from.x + 60, y = from.y + 60;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y - 40, { steps: 8 });
  const mid = await obj.boundingBox();
  assert.ok(Math.abs(mid.x - from.x - 30) < 2 && Math.abs(mid.y - from.y + 40) < 2, JSON.stringify({ from, mid }));
  // Past the top it still gives a little, then rests on the edge.
  await page.mouse.move(x + 30, field.y - 60, { steps: 8 });
  const past = (await obj.boundingBox()).y - field.y;
  assert.ok(past < -4 && past > -29, String(past));
  await page.mouse.up();
  await still(page);
  const rest = await obj.boundingBox();
  assert.ok(Math.abs(rest.y - field.y) < 2 && Math.abs(rest.x - from.x - 30) < 2, JSON.stringify({ field, rest }));
});

test("going Home any way keeps the conversation up as Home comes in, and it's gone after or if you turn back", { timeout: 90000 }, async (t) => {
  // The pane stays mounted under Home, as in the app.
  const code = STYLED.replace(/function Demo\(\) \{[^]*?\n\}/, `window.go = (view) => setState({ view });
function Demo() {
  const s = useAppState();
  const a = s.agents[s.selectedSession?.Agent ?? "a1"];
  return <div className={"app" + (s.view === "home" ? " is-overlay" : "")} style={{height: "850px"}}>
    <div className="column column-terminal"><WorkspaceBar agent={a} canRead={true}/><div className="fluid-stage" data-studio="left"><h1>{a.name}</h1></div></div>
    {s.view === "home" && <Home app={{}}/>}
  </div>;
}`);
  const { page, ready } = await openPage(t, code, { before: [() => {
    const animate = Element.prototype.animate;
    window.held = [];
    Element.prototype.animate = function (frames, timing) {
      const run = animate.call(this, frames, timing);
      if (this.matches(".column-terminal")) (run.pause(), window.held.push({ run, frames }));
      return run;
    };
  }] });
  const pane = page.locator(".column-terminal");
  const shown = () => pane.evaluate((el) => getComputedStyle(el).visibility);
  const go = (view) => page.evaluate((v) => window.go(v), view);
  const held = () => page.evaluate(() => window.held.length);
  await page.getByRole("button", { name: "Fluid", exact: true }).click();
  const item = page.locator(".fluid-object").first();
  await ready(item);
  await item.click();
  await until(shown, "visible");
  // Not the bar's own button: the rail and the keys only change the view.
  await go("home");
  await until(held, 1);
  assert.equal(await shown(), "visible");
  assert.match(await page.evaluate(() => window.held[0].frames.at(-1).transform), /scale/);
  await page.evaluate(() => window.held[0].run.finish());
  await until(shown, "hidden");
  // Straight back, mid-way: nothing of it stays.
  await go("sessions");
  await go("home");
  await until(held, 2);
  await go("sessions");
  await until(() => page.locator("[data-leaving], .fluid-carried").count(), 0);
  assert.equal(await pane.evaluate((el) => getComputedStyle(el).opacity), "1");
  // Reduce motion: it fades where it is.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await go("home");
  await until(held, 3);
  assert.equal(await page.evaluate(() => window.held[2].frames.at(-1).transform), "none");
});
