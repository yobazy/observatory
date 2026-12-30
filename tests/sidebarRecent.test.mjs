// Recent, in the sidebar: the threads you haven't marked active, from every
// project, the one you last wrote to first.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h } from "react";
import { getState, setState } from "${src}nebula/store.ts";
import { SidebarRecent, useRecentWork } from "${src}components/SidebarRecent.tsx";
const thread = (id, at, wrote, over = {}) => ({ id, name: id, worktree_id: at, kind: "claude", status: "finished", unseen: false, archived: false, status_changed_at: 100, recent_prompts: [{ text: "go", submitted_at: wrote }], ...over });
const project = (id, name) => ({ id, name, repo_path: "/" + name, sort_order: 0 });
const tree = (id, p) => ({ id, project_id: p, path: "/" + id, branch: "main", is_main: true });
setState({
  view: "sessions",
  projects: { p: project("p", "shop"), q: project("q", "billing"), h: project("h", "old") },
  worktrees: { w: tree("w", "p"), x: tree("x", "q"), y: tree("y", "h"), z: { ...tree("z", "p"), is_main: false }, v: { ...tree("v", "q"), is_main: false } },
  agents: { a: thread("a", "w", 2), b: thread("b", "x", 5), marked: thread("marked", "z", 9), gone: thread("gone", "v", 8, { archived: true }), hid: thread("hid", "y", 7) },
  prefs: { ...getState().prefs, activeThreads: { marked: 1 }, hiddenProjects: { "/old": 1 } },
});
window.wrote = (id, at) => flushSync(() => setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents[id], recent_prompts: [{ text: "go", submitted_at: at }] } } })));
window.done = (id, at) => flushSync(() => setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents[id], status_changed_at: at } } })));
window.mark = (activeThreads) => flushSync(() => setState((s) => ({ prefs: { ...s.prefs, activeThreads } })));
window.opened = () => getState().selectedSession?.Agent;
const Page = () => h(SidebarRecent, { items: useRecentWork(), onMenu() {} });
createRoot(document.getElementById("root")).render(h(Page));
`;

test('Recent lists every project’s unmarked threads, and only your writing to one moves it', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.recent-work'));
  const rows = () => page.locator('.recent-work .side-row').evaluateAll((all) => all.map((r) => r.dataset.agent));
  // Not what's marked (it's in Active), archived, or in a project you hid.
  assert.deepEqual(await rows(), ['b', 'a']);
  assert.match(await page.locator('.recent-work').innerText(), /last messaged first/);
  await page.evaluate(() => window.done('a', 999));
  assert.deepEqual(await rows(), ['b', 'a']);
  await page.evaluate(() => window.wrote('a', 6));
  await until(rows, ['a', 'b']);
  await page.evaluate(() => window.mark({}));
  await until(rows, ['marked', 'a', 'b']);
  await page.locator('[data-agent="b"]').click();
  assert.equal(await page.evaluate(() => window.opened()), 'b');
});
