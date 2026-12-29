// The bar under the Active list: dragging it sizes the list, and the height is kept.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

const PAGE = `
import "${src}styles.css";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h } from "react";
import { getState, setState } from "${src}nebula/store.ts";
import { ActiveGroup } from "${src}components/ActiveGroup.tsx";
import { toggleMoreInProject } from "${src}components/MoreInProject.tsx";
const ids = Array.from({ length: 30 }, (_, i) => "t" + i);
const thread = (id, i) => ({ id, name: id, worktree_id: "w", kind: "claude", status: "finished", unseen: false, archived: false, status_changed_at: i + 1, recent_prompts: [{ text: "go", submitted_at: i + 1 }] });
setState({
  view: "sessions",
  projects: { p: { id: "p", name: "shop", repo_path: "/shop", sort_order: 0 } },
  worktrees: { w: { id: "w", project_id: "p", path: "/shop", branch: "main", is_main: true } },
  agents: Object.fromEntries(ids.map((id, i) => [id, thread(id, i)])),
  selectedProject: "p",
  prefs: { ...getState().prefs, activeThreads: Object.fromEntries(ids.map((id, i) => [id, i + 1])) },
});
let root;
window.show = () => flushSync(() => (root = createRoot(document.getElementById("root"))).render(h(ActiveGroup, { onMenu() {} })));
window.again = () => (root.unmount(), window.show());
window.more = () => flushSync(() => toggleMoreInProject(false, () => {}));
window.show();
`;

test('the Active list is dragged taller and shorter, keeps its height, and goes back on a double-click', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await page.setViewportSize({ width: 400, height: 900 });
  const bar = page.getByRole('separator', { name: 'Resize the Active list' });
  await ready(bar);
  const height = () => page.evaluate(() => document.querySelector('.active-rows').offsetHeight);
  const drag = async (by) => {
    const b = await bar.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 4);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + 4 + by, { steps: 4 });
    await page.mouse.up();
  };
  await until(height, 378);

  await drag(100);
  await until(height, 478);
  await page.evaluate(() => window.again());
  await until(height, 478);

  // Past what the window has room for it stops, and comes back at once.
  await drag(400);
  await until(height, 580);
  await bar.focus();
  await page.keyboard.press('ArrowUp');
  await until(height, 570);

  // With the project's other threads open too, no shorter than undragged.
  await page.setViewportSize({ width: 400, height: 700 });
  await page.evaluate(() => window.more());
  await until(height, 294);
  await page.evaluate(() => window.more());
  await until(height, 380);
  await page.setViewportSize({ width: 400, height: 900 });

  await drag(-800);
  await until(height, 90);
  await bar.dblclick();
  await until(height, 378);
  assert.equal(await page.evaluate(() => localStorage.getItem('observatory.width.activeRows')), '');
});
