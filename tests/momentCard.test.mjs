// A marked moment's card (Moments.tsx), with real keys in a real browser: its
// pickers' menus open over it, and the note, Enter and Esc have to carry on
// as if they weren't there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, pause, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { MomentCard } from "${src}components/Moments.tsx";
import { markMoment } from "${src}nebula/moments.ts";
import { setState } from "${src}nebula/store.ts";
const project = (id) => ({ id, name: id, repo_path: "/repos/" + id, sort_order: 0 });
setState({ projects: { alpha: project("alpha"), beta: project("beta") }, selectedProject: "alpha",
  prefs: { workspaces: [{ id: "w", name: "Redo", machine: null, repo: "/repos/beta", threads: [], plan: [], at: 1 }] } });
createRoot(document.getElementById("root")).render(createElement(MomentCard));
void markMoment();
`;

test("a moment's note keeps the keys through its pickers", { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const note = page.getByRole('textbox', { name: 'What did you notice' });
  await ready(note);
  const card = page.getByRole('dialog', { name: 'Marked moment' });
  const inNote = () => note.evaluate((el) => el === document.activeElement);

  await page.keyboard.type('one');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('two');
  assert.equal(await note.inputValue(), 'one\ntwo');

  // Esc closes the menu, not the card.
  await page.getByRole('button', { name: 'Project: alpha' }).click();
  await page.getByRole('menu', { name: 'Project' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await card.getAttribute('data-state'), 'open');
  assert.ok(await inNote(), 'the note lost the focus to a menu that closed');

  assert.equal(await page.getByRole('button', { name: /^Workspace: / }).count(), 0);
  // A press this soon after a menu closed is taken as the one that closed it.
  await pause(page, 120);
  await page.getByRole('button', { name: 'Project: alpha' }).click();
  await page.getByRole('menuitemradio', { name: 'beta' }).click();
  await page.getByRole('button', { name: 'Project: beta' }).waitFor();
  assert.ok(await inNote(), 'the note lost the focus to a pick');

  // Only a project with workspaces has one to pick; alpha had none.
  await page.getByRole('button', { name: 'Workspace: None' }).click();
  await page.getByRole('menuitemradio', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Workspace: Redo' }).waitFor();
  assert.ok(await inNote(), 'the note lost the focus to a workspace');

  await page.getByRole('button', { name: /^Model: / }).click();
  await page.locator('.strip-menu').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await inNote(), 'the note lost the focus to the model menu');

  await page.keyboard.press('Enter');
  await card.waitFor({ state: 'detached' });
});

test("choosing a thread routes the main action and command-enter to it, never to a new task", { timeout: 90000 }, async (t) => {
  const code = PAGE.replace("void markMoment();", `
    setState({ worktrees: { w: { id: "w", project_id: "alpha", is_main: true, path: "/repos/alpha" } },
      agents: { a: { id: "a", name: "Design", kind:"codex", role:"worker", session_id: "s", worktree_id: "w", archived:false } } });
    window.mark = markMoment;
    void markMoment();
  `);
  const { page, ready } = await openPage(t, code, {
    before: [() => localStorage.setItem("observatory.homeLayout", "fluid")],
    swap: { "/nebula/queue.ts": (s) => s.replace("export async function enqueue(", `
      export async function enqueue(a, text, opts) { window.sent = { id:a.id, text, opts }; return "sent"; }
      async function unusedEnqueue(`) },
  });
  const note = page.getByRole("textbox", { name: "What did you notice" });
  const picker = page.getByLabel("Feedback thread");
  const task = page.getByRole("button", { name: /Start separate task/ });
  await ready(task);
  await picker.selectOption("a");
  await note.fill("A quieter header");
  await ready(page.getByRole("button", { name: /Send to Design/ }));
  assert.equal(await task.count(), 0);
  await note.press("Meta+Enter");
  await page.waitForFunction(() => window.sent && localStorage.getItem("observatory.fluidLook.request"));
  const sent = await page.evaluate(() => window.sent);
  assert.equal(sent.id, "a");
  assert.equal(sent.opts.stay, true);
  assert.match(sent.text, /My feedback: A quieter header/);
  assert.match(sent.text, /Fluid trial [a-f0-9-]+/);
  await page.evaluate(() => window.mark());
  await ready(page.getByRole("button", { name: /Send to Design/ }));
  await page.getByRole("button", { name: "Separate task…", exact: true }).click();
  await ready(task);
});
