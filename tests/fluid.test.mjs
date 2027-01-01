import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, geometry, readPositions } from "../src/nebula/fluid.ts";
import { openPage, src, still, until } from "./support/page.mjs";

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
            for (const q of placed.slice(0, i)) {
              assert.ok(Math.abs(p.x - q.x) >= g.w || Math.abs(p.y - q.y) >= g.h, JSON.stringify({ g, placed }));
            }
          }
        }
      }
    }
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
  await until(() => objects.count(), 5);
  assert.match(await objects.first().innerText(), /Edit page 1/);
  await press("Next objects");
  await until(() => objects.count(), 4);
  await press("Previous objects");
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
  await until(() => objects.count(), 1);
  await press("Next objects");
  await press("Quiet header");
  await press("Keep");
  assert.equal((await saved()).focus, "one");
  await page.reload();
  await ready(quiet);
  await press("Live design");
  await press("Undo layout");
  await until(() => objects.count(), 5);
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
  await press("7 need you");
  await until(() => pager.innerText(), "1–5 of 7");
  await press("Next objects");
  await until(() => objects.count(), 2);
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
  await until(() => objects.count(), 4);
  await page.getByLabel("Workspace", {exact:true}).selectOption("launch");
  await header.getByRole("button", {name:"Open plan"}).click();
  await ready(page.locator(".ws-page .fluid-board"));
  await oneRow();
  await press("List view");
  await until(() => objects.count(), 2);
});
