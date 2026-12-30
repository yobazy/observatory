// Fluid's board pulled up over the open thread, which stays as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, src, until } from "./support/page.mjs";

const PAGE = `
import "${src}styles.css";
import "${src}quick.css";
import { createRoot } from "react-dom/client";
import { FluidPull } from "${src}components/FluidPull.tsx";
import { WorkspaceBar } from "${src}components/WorkspaceBar.tsx";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
const agent = (id, worktree_id, name, at) => ({ id, worktree_id, name, kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, cloud_session_id: null, issue_url: null, custom_harness: null, status_changed_at: at, model: null, effort: null, role: "worker", sort_order: 0, recent_prompts: [] });
const tree = (id) => ({ id, project_id: id, path: "/r/" + id, branch: "main", is_main: true, sort_order: 0 });
const project = (id) => ({ id, name: id, repo_path: "/r/" + id, sort_order: 0 });
setState({ loaded: true, view: "sessions", projects: { shop: project("shop"), tools: project("tools") }, worktrees: { shop: tree("shop"), tools: tree("tools") },
  agents: { a1: agent("a1", "shop", "Cart sync", 3000), a2: agent("a2", "shop", "Checkout page", 2000), b1: agent("b1", "tools", "Sharpen the saw", 1000) },
  prefs: { workspaces: [{ id: "launch", name: "Launch", machine: null, repo: "/r/shop", at: 1, threads: ["a1", "a2"], plan: [] }] },
  selectedProject: "shop", selectedSession: { Agent: "a1" } });
window.go = (view) => setState({ view });
window.at = () => getState().selectedSession.Agent + " " + getState().view;
function App() {
  const s = useAppState();
  const open = s.agents[s.selectedSession.Agent];
  return <div style={{ height: "800px", display: "flex", flexDirection: "column" }}><h1>{open.name}</h1><WorkspaceBar agent={open} canRead />
    <div className="pane-body"><div className="chat" style={{ position: "absolute", inset: 0, overflow: "auto" }}><div style={{ height: 3000 }} /><textarea aria-label="Reply" /></div><button className="quick-btn-term">Quick</button>
      <FluidPull agent={open} phone={false} /></div></div>;
}
createRoot(document.getElementById("root")).render(<App />);`;

const fluid = [() => localStorage.setItem("observatory.homeLayout", "fluid")];

test("the board comes up over a thread and goes, leaving the reply, its cursor and the scroll alone", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: fluid });
  const board = page.getByRole("dialog", { name: "Board" });
  const pull = page.getByRole("button", { name: "Board", exact: true });
  const reply = page.getByLabel("Reply");
  await reply.fill("Half a thought");
  await reply.evaluate((el) => el.setSelectionRange(4, 4));
  const place = () => page.evaluate(() => ({ at: document.querySelector(".chat").scrollTop, caret: document.querySelector("textarea").selectionStart, words: document.querySelector("textarea").value, keys: document.activeElement.tagName }));
  const before = await place();
  assert.ok(before.at > 0);
  for (const [up, down] of [["key", "Escape"], ["click", "click"], ["key", "key"]]) {
    await (up === "click" ? pull.click() : page.keyboard.press("Meta+Shift+B"));
    await ready(board);
    // Where the thread is; nothing typed reaches what's under it.
    await until(() => board.getByLabel("Workspace", { exact: true }).inputValue(), "launch");
    // Over the terminal's own button too (inert, so nothing finds it by its place).
    const layer = (el) => Number(getComputedStyle(el).zIndex);
    assert.ok((await page.locator(".fluid-pull-room").evaluate(layer)) > (await page.locator(".quick-btn-term").evaluate(layer)));
    await page.keyboard.type("x");
    await (down === "click" ? pull.click() : page.keyboard.press(down === "key" ? "Meta+Shift+B" : down));
    await until(() => board.count(), 0);
    await until(place, before);
  }
});

test("what's picked on it opens, in another project or the thread already open", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: fluid });
  const board = page.getByRole("dialog", { name: "Board" });
  const pull = page.getByRole("button", { name: "Board", exact: true });
  await pull.click();
  await ready(board);
  await board.locator(".fluid-object", { hasText: "Cart sync" }).click();
  await until(() => board.count(), 0);
  assert.equal(await page.evaluate(() => window.at()), "a1 sessions");
  await pull.click();
  await board.getByRole("button", { name: "tools" }).click();
  await board.locator(".fluid-object", { hasText: "Sharpen the saw" }).click();
  await until(() => page.locator("h1").innerText(), "Sharpen the saw");
  await until(() => board.count(), 0);
  // In no workspace, and from a page over it.
  await pull.click();
  await ready(board);
  await page.evaluate(() => window.go("usage"));
  await until(() => board.count(), 0);
  await page.keyboard.press("Meta+Shift+B");
  await ready(board);
  assert.equal(await page.evaluate(() => window.at()), "b1 sessions");
  // The bar over it is still there to switch by.
  await board.getByRole("button", { name: "shop" }).first().click();
  await board.locator(".fluid-object", { hasText: "Checkout page" }).click();
  await until(() => page.locator("h1").innerText(), "Checkout page");
  await pull.click();
  await ready(board);
  await page.locator(".ws-bar-thread.is-on").click();
  await until(() => board.count(), 0);
});

test("Classic has no board to pull up", { timeout: 90000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator("h1"));
  await page.keyboard.press("Meta+Shift+B");
  assert.equal(await page.getByRole("button", { name: "Board", exact: true }).count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
});
