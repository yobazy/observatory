// A marked moment's card (Moments.tsx), with real keys in a real browser: its
// pickers' menus open over it, and the note, Enter and Esc have to carry on
// as if they weren't there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { MomentCard } from "${src}components/Moments.tsx";
import { markMoment } from "${src}nebula/moments.ts";
import { setState } from "${src}nebula/store.ts";
const project = (id) => ({ id, name: id, repo_path: "/repos/" + id, sort_order: 0 });
setState({ projects: { alpha: project("alpha"), beta: project("beta") }, selectedProject: "alpha" });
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

  // A press this soon after a menu closed is taken as the one that closed it.
  await page.waitForTimeout(120);
  await page.getByRole('button', { name: 'Project: alpha' }).click();
  await page.getByRole('menuitemradio', { name: 'beta' }).click();
  await page.getByRole('button', { name: 'Project: beta' }).waitFor();
  assert.ok(await inNote(), 'the note lost the focus to a pick');

  await page.getByRole('button', { name: /^Model: / }).click();
  await page.locator('.strip-menu').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await inNote(), 'the note lost the focus to the model menu');

  await page.keyboard.press('Enter');
  await card.waitFor({ state: 'detached' });
});
