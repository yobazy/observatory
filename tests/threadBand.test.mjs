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
import { ThreadMore } from "${src}web/ThreadSheet.tsx";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { takeAll } from "${src}nebula/healthLoad.ts";
import { foldPr } from "${src}nebula/prFold.ts";
const agent = (id, name, prompts, at) => ({ id, worktree_id: "w", name, kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: id, claude_session_id: id, status_changed_at: at, created_at: at, model: null, effort: null, recent_prompts: prompts.map((text) => ({ text, submitted_at: at })) });
const pr = foldPr({ number: 673, url: "https://github.com/acme/shop/pull/673", title: "Fix", state: "MERGED", headRefName: "fix-cart", baseRefName: "main", statusCheckRollup: [] });
setState({
  loaded: true,
  view: "sessions",
  agents: { a: agent("a", "Killer Feature Study", ["Study it"], 1000), b: agent("b", "Review 673", ["Review PR #673 as a fresh reviewer"], 2000) },
  projects: { p: { id: "p", name: "observatory", repo_path: "/r/shop" } },
  worktrees: { w: { id: "w", project_id: "p", branch: "fix-cart", path: "/r/w", is_main: false } },
  machineOf: { a: "linux", b: "linux", w: "linux", p: "linux" },
  prs: { w: { kind: "found", at: Date.now(), branch: "fix-cart", pr } },
  shelf: { a: [{ path: "/r/w/MOTION.md", at: 1 }, { path: "/r/w/SPEC.md", at: 2 }] },
  selectedSession: { Agent: "a" },
});
takeAll("linux", [{ agent: "a", context: { used: 60000, window: 200000, model: null, at: 1, estimated: false }, compactions: [] }]);
window.app = {
  getState,
  as: (kind, status) => setState((s) => ({
    agents: { ...s.agents, a: { ...s.agents.a, status } },
    prefs: { ...s.prefs, careLevels: kind === "plain" ? {} : { a: "careful" }, permissionsDefault: kind === "plain" ? "ask" : "free" },
    projects: { p: { ...s.projects.p, name: kind === "long" ? "client-branding-strategy" : "observatory" } },
  })),
};
function Phone() {
  return h("div", { className: "app is-phone" }, h(ThreadMore));
}
function Page() {
  const s = useAppState();
  const [read, setRead] = useState(true);
  window.app.setRead = setRead;
  return h("div", { className: "app", style: { display: "block" } }, h(ThreadBand, { agent: s.agents.a, canRead: true, shown: { read, terminal: !read }, onRead() {}, onTerminal() {}, onSplit() {} }));
}
createRoot(document.getElementById("root")).render(h(location.hash === "#phone" ? Phone : Page));
`;

test('nothing in the band is cut in half, and the name and stage stay', { timeout: 180_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.stage-chip'));
  const wrong = [];
  // Text runs wider on some machines than others, so by more than any differ.
  for (const [kind, status, spacing] of [['plain', 'finished', 0], ['plain', 'running', 0], ['plain', 'running', 1], ['chips', 'finished', 1], ['chips', 'running', 0], ['long', 'needs_feedback', 1]]) {
    await page.evaluate(([k, s, px]) => {
      window.app.as(k, s);
      document.querySelector('.app').style.letterSpacing = `${px}px`;
    }, [kind, status, spacing]);
    for (const read of [true, false]) {
      await page.evaluate((r) => window.app.setRead(r), read);
      // The Read view says the context and permissions under its reply box.
      assert.equal(await page.locator('.ctx-meter').count(), read ? 0 : 1);
      assert.equal(await page.locator('.care-mark').count(), kind === 'plain' ? 0 : read ? 1 : 2);
      for (let width = 1500; width >= 400; width -= 10) {
        await page.setViewportSize({ width, height: 700 });
        const got = await page.evaluate(() => {
          const box = (e) => e.getBoundingClientRect();
          const [title, meta] = [box(document.querySelector('.pane-title')), box(document.querySelector('.pane-meta'))];
          // On the one line there is; what wrapped under it isn't seen.
          const seen = (e) => e.getClientRects().length > 0 && box(e).top < meta.bottom;
          const items = [...document.querySelectorAll('.pane-meta > *')].filter(seen);
          const cut = items.filter((e) => box(e).right > Math.min(meta.right, title.right) + 0.5 || box(e).bottom > meta.bottom + 0.5 || box(e).top < meta.top - 0.5);
          return { cut: cut.map((e) => e.className), name: box(document.querySelector('.pane-name')).width, stage: seen(document.querySelector('.stage-chip')) };
        });
        if (got.cut.length || got.name < 90 || !got.stage) wrong.push({ kind, status, spacing, read, width, ...got });
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('its stage opens every stage and its other threads, and "…" has its files', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const chip = page.locator('.stage-chip');
  await ready(chip);
  // Wide enough for the stage's words in any font.
  await page.setViewportSize({ width: 1800, height: 700 });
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

test("the phone's sheet has the files too, in a panel that fits", { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => { location.hash = '#phone'; location.reload(); });
  const more = page.locator('.phone-more-btn');
  await ready(more);
  await more.click();
  await page.getByText('Files it showed').click();
  const files = page.getByRole('dialog', { name: 'Files', exact: true });
  await files.getByText('MOTION.md').waitFor();
  // Once it's done opening, and the sheet has gone.
  await page.waitForTimeout(700);
  const box = await files.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 800, JSON.stringify(box));
  assert.ok(await files.getByText('SPEC.md').isVisible());
});
