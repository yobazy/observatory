// Recent, in the sidebar: the threads you haven't marked active, from every
// project, the one you last wrote to first.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src, still, until } from './support/page.mjs';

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

const LIST = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { createElement as h } from "react";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { Sidebar } from "${src}components/Sidebar.tsx";
import { GoToButton } from "${src}web/GoTo.tsx";
const range = (n) => Array.from({ length: n }, (_, i) => i);
const by = (all) => Object.fromEntries(all.map((x) => [x.id, x]));
setState({
  loaded: true, view: "sessions", selectedProject: "p0", selectedSession: { Agent: "a0" },
  projects: by(range(30).map((i) => ({ id: "p" + i, name: "Shop " + i, repo_path: "/shop" + i, sort_order: i }))),
  worktrees: by(range(30).map((i) => ({ id: "w" + i, project_id: "p" + i, path: "/shop" + i, branch: "main", is_main: true }))),
  agents: by(range(9).map((i) => ({ id: "a" + i, name: "Task " + i, worktree_id: "w" + i, kind: "claude", status: "finished", unseen: false, archived: false, alive: true, status_changed_at: 100, recent_prompts: [{ text: "go", submitted_at: 50 - i }] }))),
});
window.picked = () => getState().selectedProject;
const none = () => {};
function Page() {
  useAppState();
  return h("div", { className: "column column-sidebar", style: { height: "700px", width: "390px" } },
    h(Sidebar, new Proxy({}, { get: (_, k) => (/^on[A-Z]/.test(String(k)) ? none : undefined) })),
    h(GoToButton));
}
createRoot(document.getElementById("root")).render(h(Page));
`;

test('a project you go to shows in the list, though Projects was folded away', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, LIST);
  await page.setViewportSize({ width: 390, height: 700 });
  const fold = page.locator('.projects-fold');
  const open = () => fold.getAttribute('aria-expanded');
  const row = page.locator('.project-row.is-selected');
  const inView = () => row.evaluateAll((all) => all.some((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }));
  await ready(fold);
  // Nine recent threads: folded until asked for.
  assert.equal(await open(), 'false');
  assert.equal(await row.count(), 0);

  // On a busy machine the fold may start after the usual scroll delay.
  await page.addStyleTag({ content: '.fold.is-shown:has(> #sidebar-projects) { transition-delay: 500ms; }' });

  // The phone's Go to.
  await page.getByRole('button', { name: /^Go to/ }).click();
  await page.locator('.goto-input').fill('Shop 27');
  await page.getByRole('button', { name: /Shop 27/ }).first().click();
  await until(open, 'true');
  assert.equal(await page.evaluate(() => window.picked()), 'p27');
  await until(inView, true);

  // Return on one the filter found.
  await fold.click();
  await until(open, 'false');
  const filter = page.getByLabel('Filter projects');
  await filter.fill('Shop 25');
  await page.locator('.project-row').first().waitFor();
  await filter.press('Enter');
  await until(() => page.evaluate(() => window.picked()), 'p25');
  await still(page);
  assert.equal(await open(), 'true');
  assert.equal(await row.count(), 1);

  // The open thread is lit in Recent and under its project.
  await page.locator('.recent-work [data-agent="a0"]').click();
  await until(() => page.evaluate(() => window.picked()), 'p0');
  await still(page);
  const lit = await page.locator('[data-agent="a0"].is-selected').evaluateAll((all) => all.map((r) => r.hasAttribute('data-own-fill') === (getComputedStyle(r).backgroundColor !== 'rgba(0, 0, 0, 0)')));
  assert.deepEqual(lit, [true, true]);
});
