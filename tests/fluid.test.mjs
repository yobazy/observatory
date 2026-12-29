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

test("Fluid is optional, keeps the composer and opens the right thread, workspace and plan", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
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
  await ready(page.getByText("Reset positions"));
  await still(page);
  assert.ok((await obj.boundingBox()).x > before.x + 55);
  await press("Classic");
  assert.equal(await box.inputValue(), "Draft for the shop");
  assert.equal(await objects.count(), 0);
  await press("Fluid");
  await still(page);
  assert.ok((await obj.boundingBox()).x > before.x + 55);
  await press("Reset positions");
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
