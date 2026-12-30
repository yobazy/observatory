// "More in this project" from the keyboard: it takes the keys as it opens,
// keeps them as rows are marked and leave, and gives them back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, pause, src, still, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h, Fragment } from "react";
import { getState, setState } from "${src}nebula/store.ts";
import { ActiveGroup } from "${src}components/ActiveGroup.tsx";
import { toggleMoreInProject } from "${src}components/MoreInProject.tsx";
const thread = (id, wrote) => ({ id, name: id, worktree_id: "w", kind: "claude", status: "finished", unseen: false, archived: false, status_changed_at: wrote, recent_prompts: [{ text: "go", submitted_at: wrote }] });
setState({
  view: "sessions",
  projects: { p: { id: "p", name: "shop", repo_path: "/shop", sort_order: 0 } },
  worktrees: { w: { id: "w", project_id: "p", path: "/shop", branch: "main", is_main: true } },
  agents: { a: thread("a", 4), b: thread("b", 3), c: thread("c", 2), d: thread("d", 1) },
  selectedProject: "p",
  selectedSession: { Agent: "a" },
  prefs: { ...getState().prefs, activeThreads: { a: 1 } },
});
window.toggle = () => flushSync(() => toggleMoreInProject(false, () => {}));
window.set = (patch) => flushSync(() => setState(patch));
window.mark = (activeThreads) => window.set({ prefs: { ...getState().prefs, activeThreads } });
window.workspace = (w) => window.set({ prefs: { ...getState().prefs, workspaces: [w] } });
window.many = (n) => window.set({ agents: Object.fromEntries(Array.from({ length: n }, (_, i) => ["t" + i, thread("t" + i, n - i)])) });
window.opened = () => getState().selectedSession.Agent;
window.marked = () => Object.keys(getState().prefs.activeThreads);
createRoot(document.getElementById("root")).render(h(Fragment, null, h("textarea", { id: "reply" }), h("input", { id: "other" }), h(ActiveGroup, { onMenu() {} })));
`;

test('threads are marked one after another from the keyboard, without leaving the open one', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  const focused = () => page.evaluate(() => document.activeElement.dataset.agent ?? document.activeElement.id);
  assert.match(await page.locator('.more-head').innerText(), /More in shop\s*3/);

  await page.locator('#reply').focus();
  await page.evaluate(() => window.toggle());
  await until(focused, 'b');
  await page.keyboard.press('ArrowDown');
  await until(focused, 'c');
  await page.keyboard.press('a');
  await until(focused, 'd');
  await page.keyboard.press('a');
  await until(focused, 'b');
  assert.deepEqual(await page.evaluate(() => window.marked()), ['a', 'c', 'd']);
  assert.equal(await page.evaluate(() => window.opened()), 'a');

  await page.keyboard.press('Escape');
  await until(focused, 'reply');
});

const focusedOn = (page) => () => page.evaluate(() => document.activeElement.dataset.agent ?? document.activeElement.id);

test('marking the first thread of all keeps the keys in the list', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  await page.evaluate(() => window.mark({}));
  await page.evaluate(() => window.toggle());
  await until(focusedOn(page), 'a');
  await page.keyboard.press('a');
  await until(focusedOn(page), 'b');
  await page.keyboard.press('a');
  await until(focusedOn(page), 'c');
  assert.deepEqual(await page.evaluate(() => window.marked()), ['a', 'b']);
});

test('with Active folded, marking a thread leaves the list where it is', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  await page.evaluate(() => (window.many(30), window.mark({ t29: 1 })));
  await page.locator('.active-head').click();
  await page.locator('.active-rows:not(.more-rows)').waitFor({ state: 'detached' });
  await page.evaluate(() => window.toggle());
  await until(focusedOn(page), 't0');
  await page.locator('.group-more').click();
  await page.locator('[data-agent="t0"]').focus();
  const top = () => page.evaluate(() => document.querySelector('.more-rows').scrollTop);
  await until(top, 0);
  await page.keyboard.press('a');
  await until(focusedOn(page), 't1');
  await still(page);
  await pause(page, 500);
  assert.equal(await top(), 0);
});

test('opened with no project, it takes no keys once there is one, nor back from where they went', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  await page.evaluate(() => (window.set({ selectedProject: null }), window.toggle()));
  await ready(page.locator('.more-none'));
  await page.locator('#reply').focus();
  await page.evaluate(() => window.set({ selectedProject: 'p' }));
  await ready(page.locator('.more-rows'));
  await pause(page, 300);
  assert.equal(await focusedOn(page)(), 'reply');

  // Opened from the reply, then on to another field: closing leaves you there.
  await page.evaluate(() => window.toggle());
  await page.evaluate(() => window.toggle());
  await until(focusedOn(page), 'b');
  await page.locator('#other').focus();
  await page.evaluate(() => window.toggle());
  assert.equal(await focusedOn(page)(), 'other');
});

test('a thread in a bigger task under way is not offered: its workspace is the row, until it leaves', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  const going = (active) => page.evaluate((active) => window.workspace({ id: 'w1', name: 'Checkout', machine: null, repo: '/shop', threads: ['b'], plan: [], at: 1, ...(active && { active }) }), active);
  const listed = () => page.locator('.more-rows [data-agent]').evaluateAll((els) => els.map((e) => e.dataset.agent));
  await page.evaluate(() => window.toggle());
  await until(listed, ['b', 'c', 'd']);
  await going(5);
  await until(listed, ['c', 'd']);
  assert.match(await page.locator('.active-rows:not(.more-rows)').innerText(), /Checkout/);
  await going(0);
  await until(listed, ['b', 'c', 'd']);
});

test("in the Inbox, any project's threads can be looked through, with nothing marked and none open", { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.more-head'));
  assert.equal(await page.locator('.more-pick').count(), 0, 'the list of projects is there in Threads');
  await page.evaluate(() => {
    window.mark({});
    window.set({
      view: 'inbox',
      selectedProject: null,
      selectedSession: null,
      projects: { p: { id: 'p', name: 'shop', repo_path: '/shop', sort_order: 0 }, q: { id: 'q', name: 'blog', repo_path: '/blog', sort_order: 1 } },
      worktrees: { w: { id: 'w', project_id: 'p', path: '/shop', branch: 'main', is_main: true }, v: { id: 'v', project_id: 'q', path: '/blog', branch: 'main', is_main: true } },
    });
  });
  await page.getByLabel('Show threads in').selectOption('p');
  await until(focusedRows(page), ['a', 'b', 'c', 'd']);
  await page.getByLabel('Show threads in').selectOption('q');
  await until(() => page.locator('.more-head').innerText(), /More in blog\s*0/);
  // Opening something in a project goes back to following it.
  await page.evaluate(() => window.set({ selectedProject: 'p' }));
  await until(() => page.locator('.more-head').innerText(), /More in shop\s*4/);
});
const focusedRows = (page) => () => page.locator('.more-rows [data-agent]').evaluateAll((all) => all.map((r) => r.dataset.agent));
