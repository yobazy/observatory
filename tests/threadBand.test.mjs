// A thread's top band (ThreadBand.tsx) at any width: what it has no room for
// goes, and nothing in it is left cut in half. Its stage is in it, with every
// stage and the work's other threads a click away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import "${src}styles.css";
import "${src}components/viewOffer.css";
import { createRoot } from "react-dom/client";
import { createElement as h, useState } from "react";
import { ThreadBand } from "${src}components/ThreadBand.tsx";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { takeAll } from "${src}nebula/healthLoad.ts";
import { foldPr } from "${src}nebula/prFold.ts";
const agent = (id, name, prompts, at) => ({ id, worktree_id: "w", name, kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, claude_session_id: id, status_changed_at: at, created_at: at, model: null, effort: null, recent_prompts: prompts.map((text) => ({ text, submitted_at: at })) });
const pr = foldPr({ number: 673, url: "https://github.com/acme/shop/pull/673", title: "Fix", state: "MERGED", headRefName: "fix-cart", baseRefName: "main", statusCheckRollup: [] });
setState({
  loaded: true,
  agents: { a: agent("a", "Killer Feature Study", ["Study it"], 1000), b: agent("b", "Review 673", ["Review PR #673 as a fresh reviewer"], 2000) },
  projects: { p: { id: "p", name: "observatory", repo_path: "/r/shop" } },
  worktrees: { w: { id: "w", project_id: "p", branch: "fix-cart", path: "/r/w", is_main: false } },
  machineOf: { a: "linux", b: "linux", w: "linux", p: "linux" },
  prs: { w: { kind: "found", at: Date.now(), branch: "fix-cart", pr } },
  shelf: { a: [{ path: "/r/w/MOTION.md", at: 1 }, { path: "/r/w/SPEC.md", at: 2 }] },
  selectedSession: { Agent: "a" },
});
takeAll("linux", [{ agent: "a", context: { used: 60000, window: 200000, model: null, at: 1, estimated: false }, compactions: [] }]);
window.app = { getState };
function Page() {
  const s = useAppState();
  const [read, setRead] = useState(true);
  window.app.setRead = setRead;
  return h("div", { className: "app", style: { display: "block" } }, h(ThreadBand, { agent: s.agents.a, canRead: true, shown: { read, terminal: !read }, onRead() {}, onTerminal() {}, onSplit() {} }));
}
createRoot(document.getElementById("root")).render(h(Page));
`;

test('nothing in the band is cut in half, and the name and stage stay', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.stage-chip'));
  for (const read of [true, false]) {
    await page.evaluate((r) => window.app.setRead(r), read);
    // The Read view says the context under its reply box.
    assert.equal(await page.locator('.ctx-meter').count(), read ? 0 : 1);
    for (const width of [1500, 1100, 980, 860, 760, 700, 640, 600, 561, 480, 400]) {
      await page.setViewportSize({ width, height: 700 });
      const got = await page.evaluate(() => {
        const title = document.querySelector('.pane-title').getBoundingClientRect();
        const shown = [...document.querySelectorAll('.pane-meta > *')].filter((e) => e.getClientRects().length);
        const cut = shown.filter((e) => e.getBoundingClientRect().right > title.right + 0.5).map((e) => e.className);
        return { cut, name: document.querySelector('.pane-name').getBoundingClientRect().width, stage: document.querySelector('.stage-track').getBoundingClientRect().right <= title.right };
      });
      const at = `${read ? 'Read' : 'Terminal'} at ${width}`;
      assert.deepEqual(got.cut, [], at);
      assert.ok(got.stage, at);
      assert.ok(got.name >= 60, `${at}: the name has ${got.name}px`);
    }
  }
});

test('its stage opens every stage and its other threads, and "…" has its files', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const chip = page.locator('.stage-chip');
  await ready(chip);
  assert.match(await chip.innerText(), /Merged\s*#673/);
  await chip.click();
  const pop = page.locator('.stage-pop:not([inert])');
  assert.equal(await pop.locator('.stage-steps > li').count(), 6);
  assert.match(await pop.locator('.is-now').innerText(), /Merged/);
  // Its own button closes it, rather than closing and opening it again.
  await chip.click();
  await page.waitForFunction(() => document.querySelector('.stage-chip').getAttribute('aria-expanded') === 'false');
  await chip.click();
  await pop.locator('.stage-thread', { hasText: 'Review' }).click();
  assert.deepEqual(await page.evaluate(() => window.app.getState().selectedSession), { Agent: 'b' });
  await page.locator('.band-more').click();
  await page.getByText('Files it showed (2)').click();
  const files = page.getByRole('dialog', { name: 'Files' });
  await files.getByText('MOTION.md').waitFor();
  // It goes with its last file.
  await files.getByLabel('Remove MOTION.md from the shelf').click();
  await files.getByLabel('Remove SPEC.md from the shelf').click();
  await files.waitFor({ state: 'detached' });
});
