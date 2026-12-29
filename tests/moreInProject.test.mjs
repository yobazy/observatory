// "More in this project" from the keyboard: it takes the keys as it opens,
// keeps them as rows are marked and leave, and gives them back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h, Fragment } from "react";
import { getState, setState } from "${src}nebula/store.ts";
import { MoreInProject, toggleMoreInProject } from "${src}components/MoreInProject.tsx";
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
window.opened = () => getState().selectedSession.Agent;
window.marked = () => Object.keys(getState().prefs.activeThreads);
createRoot(document.getElementById("root")).render(h(Fragment, null, h("textarea", { id: "reply" }), h(MoreInProject, { folded: false, onMenu() {} })));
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
