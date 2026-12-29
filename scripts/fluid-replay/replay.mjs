// Run with npm run test:fluid. Blood supplies every event order and the
// expected state after each event. The browser uses the real Fluid Plan.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, src, until } from "../../tests/support/page.mjs";

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { setState } from "${src}nebula/store.ts";
import { WorkspacePlan } from "${src}components/WorkspacePlan.tsx";
import { readCard } from "${src}nebula/replycard.ts";

const threads = Array.from({length: 50}, (_, i) => "chat-" + i);
const agents = Object.fromEntries(threads.map((id, i) => [id, {
  id, name: i ? "Page " + i : "Checkout", kind: "claude", role: "worker",
  worktree_id: "w", session_id: id, status: "finished", status_changed_at: 0,
  archived: false, alive: true, unseen: true, recent_prompts: []
}]));
const ws = { id: "shop", name: "Summer collection", machine: null, repo: "/shop", at: 1, threads, plan: [] };
setState({agents, view: "sessions", prefs: {workspaces: [ws]},
  worktrees: {w:{id:"w", project_id:"p", path:"/shop", is_main:true}},
  projects: {p:{id:"p", name:"Northwind", repo_path:"/shop"}}});
const target = threads[0];
window.questions = [{agent:agents[threads[1]], n:3, earlier:[], card:{
  ...readCard(""), asks:[{n:1, text:"Which photo should lead?", options:[]}]
}}];

const pending = new Map();
window.reads = 0;
window.read = async (agent) => {
  window.reads++;
  const stamp = agent.status_changed_at;
  if (stamp > 0) await new Promise(resolve => pending.set(stamp, resolve));
  const tasks = ["Layout", "Mobile", "Shipping"].map((task, i) =>
    (i < stamp % 4 ? "[x] " : "[ ] ") + task);
  return {entries:[{kind:"claude", n:1, steps:[],
    text:["~~~obs-checklist","Launch",...tasks,"~~~"].join("\\n")}]};
};

window.start = stamp => setState({agents:{...agents,
  [target]:{...agents[target], status_changed_at:stamp}}});
window.pending = stamp => pending.has(stamp);
window.finish = stamp => {
  pending.get(stamp)();
  pending.delete(stamp);
};
createRoot(document.getElementById("root")).render(<WorkspacePlan ws={ws}/>);
`;

const swap = {
  "/nebula/decisions.ts": (s) => s
    .replace("return useSyncExternalStore(listen, () => list);", "return window.questions;")
    .replace(/(export async function transcriptOf.*?\{\n)/, "$1 return window.read(agent);\n"),
};

test("Fluid keeps a draft and the latest progress across all three-read schedules", {timeout: 90000}, async (t) => {
  const cwd = new URL("./", import.meta.url);
  execFileSync("blood", ["test"], {cwd, stdio:"inherit"});
  const schedules = JSON.parse(execFileSync("blood", ["run"], {cwd, encoding:"utf8"}));
  assert.equal(schedules.length, 15);
  const {page, ready} = await openPage(t, PAGE, {
    swap, before:[() => localStorage.setItem("observatory.homeLayout", "fluid")],
  });
  const titles = page.locator(".ws-auto-title");
  await ready(titles.nth(49));
  await page.locator(".ws-question").click();
  const draft = page.getByLabel("Answer Page 1");
  await draft.fill("Try the wide shot");
  const start = async (stamp) => {
    await page.evaluate(n => window.start(n), stamp);
    await until(() => page.evaluate(n => window.pending(n), stamp), true);
  };
  const finish = stamp => page.evaluate(n => window.finish(n), stamp);

  for (const [index, steps] of schedules.entries()) {
    // Unique stamps prevent reuse of an earlier run's cache or read.
    const base = index * 4;
    if (base) {
      await start(base);
      await finish(base);
      await until(() => titles.first().innerText(), "Launch · 0 of 3 done");
    }
    for (const [i, step] of steps.entries()) {
      const stamp = base + step.revision;
      if (step.start) await start(stamp);
      else await finish(stamp);
      // A stale result must have time to reach the screen even when
      // the expected value is unchanged.
      const state = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return [document.querySelector(".ws-auto-title").innerText, document.activeElement.value];
      });
      assert.deepEqual(state, ["Launch · " + step.visible + " of 3 done", "Try the wide shot"],
        "Schedule " + (index + 1) + ", event " + (i + 1) + ": " + JSON.stringify(steps));
    }
  }
  assert.equal(await titles.count(), 50);
  // One initial load and four reads per case, except the initial reset.
  assert.equal(await page.evaluate(() => window.reads), 50 + 4 * schedules.length - 1);
  t.diagnostic("50 chats, 15 schedules, 90 intermediate states checked");
});
