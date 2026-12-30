// A workspace's lead: which thread it is, what it's told, and starting one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutAdded, withoutAddedLine } from "../src/nebula/addedLines.ts";
import { allLeadIds, entersAt, leadNote, leadStartPrompt, ledBy, withLeadNote } from "../src/nebula/workspaceLead.ts";
import { joined, left, workspacesIn } from "../src/nebula/workspaces.ts";
import { isLeadThread } from "../src/nebula/lead.ts";
import { openPage, src, until } from "./support/page.mjs";

const ws = (id, over = {}) => ({ id, name: id, machine: null, repo: "/r/shop", threads: [], plan: [], at: 1, ...over });
const agent = (id, over = {}) => ({ id, name: "Do " + id, worktree_id: "w", archived: false, status: "finished", status_changed_at: 1, recent_prompts: [], ...over });
const world = (...list) => ({ agents: Object.fromEntries(list.map((a) => [a.id, a])), worktrees: { w: { branch: "main" } } });

test("a workspace opens on its lead, and where you were when it has none or it's put away", () => {
  const w = ws("a", { threads: ["l", "t"], lead: "l" });
  assert.equal(entersAt(world(agent("l"), agent("t")), w, "t").id, "l");
  assert.equal(entersAt(world(agent("l", { archived: true }), agent("t")), w, "t").id, "t");
  assert.equal(entersAt(world(agent("l"), agent("t")), { ...w, lead: undefined }, "t").id, "t");
});

test("the lead is one of its threads: made one it joins, and out of the workspace it leads nothing", () => {
  const list = [ws("a", { threads: ["t"] }), ws("b", { threads: ["l"], lead: "l" })];
  const led = ledBy(list, "a", "l", 5);
  assert.deepEqual(led, [ws("a", { threads: ["t", "l"], lead: "l", at: 5 }), ws("b")]);
  assert.equal(ledBy(led, "a", "l", 9), led);
  assert.deepEqual(ledBy(led, "a", null, 6)[0], ws("a", { threads: ["t", "l"], at: 6 }));
  assert.deepEqual(left(led, "a", "l", 7)[0], ws("a", { threads: ["t"], at: 7 }));
  assert.equal(joined(led, "b", ["t"], 8)[0].lead, "l");
  assert.equal(workspacesIn({ workspaces: JSON.parse(JSON.stringify(led)) })[0].lead, "l");
  assert.equal(workspacesIn({ workspaces: [{ ...ws("a", { threads: ["t"] }), lead: "gone" }] })[0].lead, undefined);
  assert.deepEqual([...allLeadIds({}, { workspaces: led })], ["l"]);
});

test("your message tells it how things stand when that has changed, and shows as you wrote it", () => {
  const w = ws("a", { goal: "Sell (more) chairs", threads: ["l", "t", "old"], lead: "l", plan: [{ id: "1", text: "Draw", done: true }, { id: "2", text: "Build", owner: "work" }, { id: "3", text: "Try it" }] });
  const s = world(agent("l"), agent("t", { status: "needs_feedback", name: "Cart\n\npage" }), agent("old", { archived: true }));
  const note = leadNote(s, w);
  assert.match(note, /1 of 3 done; left: Build \[an agent's, now\]; Try it \[the user's\]/);
  assert.match(note, /"Cart page" \(id t, needs feedback, on main\)/);
  assert.doesNotMatch(note, /Do l|Do old|\n/);
  const sent = withLeadNote("What's next?", note, []);
  assert.equal(withoutAdded(sent), "What's next?");
  assert.equal(withoutAdded(sent + " /tmp/a.png"), "What's next?\n\n/tmp/a.png");
  assert.equal(withoutAddedLine(sent.replace(/\s+/g, " ").slice(0, 199) + "…"), "What's next?");
  const heard = [{ kind: "you", text: sent }, { kind: "claude", text: "Build." }];
  assert.equal(withLeadNote("And then?", note, heard), "And then?");
  const later = leadNote(s, { ...w, plan: [] });
  assert.ok(withLeadNote("And then?", later, heard).endsWith(later));
  // Back to how it was once: that isn't what it heard last.
  assert.ok(withLeadNote("Hm", note, [...heard, { kind: "you", text: `x\n\n${later}` }]).endsWith(note));
  for (const command of ["", "/compact", "!git status", "# note"]) assert.equal(withLeadNote(command, note, []), command);
});

test("it isn't taken for the project's lead, even in a workspace named after the project", () => {
  const prompt = leadStartPrompt(ws("a", { name: "shop" }), "shop", "note");
  assert.equal(isLeadThread({ id: "l", name: "shop lead", recent_prompts: [{ text: prompt }] }, { is_main: true }, { name: "shop" }), false);
});

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { WorkspaceBar } from "${src}components/WorkspaceBar.tsx";
import { WorkspaceDialogs } from "${src}components/WorkspaceDialogs.tsx";
import { openFluidWorkspace } from "${src}components/FluidBoard.tsx";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { askWorkspace } from "${src}nebula/workspaceStore.ts";
const agent = (id, name, at) => ({ id, worktree_id: "w1", name, kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, cloud_session_id: null, issue_url: null, custom_harness: null, status_changed_at: at, model: null, effort: null, role: "worker", sort_order: 0, recent_prompts: [] });
setState({ loaded: true, view: "sessions",
  projects: { p1: { id: "p1", name: "shop", repo_path: "/r/shop", sort_order: 0 } },
  worktrees: { w1: { id: "w1", project_id: "p1", path: "/r/shop", branch: "main", is_main: true, sort_order: 0 } },
  agents: { a1: agent("a1", "Cart sync", 3000), a2: agent("a2", "Checkout page", 2000) },
  prefs: { workspaces: [{ id: "launch", name: "Launch", machine: null, repo: "/r/shop", at: 1, threads: ["a1", "a2"], plan: [] }] },
  selectedProject: "p1", selectedSession: { Agent: "a1" } });
window.ask = () => askWorkspace({ kind: "lead", id: "launch" });
window.notice = () => getState().notice;
window.enter = () => openFluidWorkspace("launch");
window.workspace = () => getState().prefs.workspaces[0];
function App() {
  const s = useAppState();
  const open = s.agents[s.selectedSession.Agent];
  return <><h1>{open?.name}</h1>{open && <WorkspaceBar agent={open} canRead />}<WorkspaceDialogs /></>;
}
createRoot(document.getElementById("root")).render(<App />);`;

test("pick a thread to lead, start a new one in its place, and have none", { timeout: 90000 }, async (t) => {
  // Nebula, as far as this needs it: a thread is listed a moment after it's started.
  const start = (text) => text
    .replace('import { createAgent } from "./actions";', `const createAgent = async (o) => {
      window.started = o;
      if (window.refuse) throw new Error("No room for another");
      const a = getState().agents.a1;
      setTimeout(() => setState({ agents: { ...getState().agents, new: { ...a, id: "new", session_id: "new", name: o.name } } }), 300);
      return "new";
    };`)
    .replace('import { readSettings } from "./client";', "const readSettings = async () => ({});")
    .replace("import { getState }", "import { getState, setState }");
  const { page, ready } = await openPage(t, PAGE, { swap: { "nebula/workspaceLeadStart.ts": start } });
  const title = page.locator("h1");
  const tabs = page.locator(".ws-bar-thread");
  const dialog = page.getByRole("dialog");
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  await ready(title);
  await press("Start lead");
  await dialog.getByRole("radio", { name: /Checkout page/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  // It opens on its lead, first in the bar, from wherever you were in it.
  await until(() => title.innerText(), "Checkout page");
  await until(() => tabs.allInnerTexts(), ["Lead", "Cart sync"]);
  await tabs.nth(1).click();
  await until(() => title.innerText(), "Cart sync");
  await page.evaluate(() => window.enter());
  await until(() => title.innerText(), "Checkout page");
  // A new one takes its place; the thread that led stays in the workspace.
  await page.evaluate(() => window.ask());
  await dialog.getByRole("radio", { name: /A new thread/ }).check();
  // One that doesn't start leaves the lead it has.
  await page.evaluate(() => { window.refuse = true; });
  await dialog.getByRole("button", { name: "Start lead" }).click();
  await until(() => page.evaluate(() => window.notice()), "No room for another");
  assert.equal(await page.evaluate(() => window.workspace().lead), "a2");
  await page.evaluate(() => { window.refuse = false; });
  await dialog.getByRole("button", { name: "Start lead" }).click();
  await until(() => title.innerText(), "Launch lead");
  const led = await page.evaluate(() => window.workspace());
  assert.equal(led.threads.length, 3);
  assert.ok(!["a1", "a2"].includes(led.lead) && led.threads.includes(led.lead));
  const { prompt, select } = await page.evaluate(() => window.started);
  assert.equal(select, false);
  assert.match(prompt, /"Cart sync" \(id a1, finished, on main\); "Checkout page" \(id a2/);
  await page.evaluate(() => window.ask());
  await dialog.getByRole("radio", { name: /No lead/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await until(() => page.evaluate(() => window.workspace().lead ?? null), null);
  assert.equal(await page.evaluate(() => window.workspace().threads.length), 3);
  await ready(page.getByRole("button", { name: "Start lead", exact: true }));
});
