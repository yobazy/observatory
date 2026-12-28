// An answer of your own on a lead's desk (DeskQuestions.tsx), with real keys in
// a real browser: its letters are words there, not picks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, useState } from "react";
import { DeskQuestions, noWithWords, pickWords } from "${src}components/DeskQuestions.tsx";
const q = (name, text) => ({ key: name, wording: name, name, askedAt: 0, q: { text, options: [{ letter: "A", label: "Dark" }, { letter: "B", label: "Light" }] } });
const items = window.only ? [{ ...q("Try it", "Run it on the Mac and tell me what you see"), q: { text: "Run it on the Mac and tell me what you see", options: [] } }] : [q("Theme", "Which theme?"), q("Size", "Which size?")];
window.sent = [];
window.noWithWords = noWithWords;
function Page() {
  const [at, show] = useState(items[0].key);
  return createElement(DeskQuestions, { agent: { id: "lead" }, items, it: items.find((x) => x.key === at), onShow: show, receipt: null, fact: () => null, onAnswer: async (it, pick) => (window.sent.push([it.name, pick, pickWords(it, pick)]), true) });
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;

test('words of your own are typed, not picked, and Enter then sends them', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const more = page.getByRole('button', { name: 'Something else…' });
  await ready(more);
  await more.click();
  await page.keyboard.type('B but bolder');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.getByRole('radio', { checked: true }).count(), 0);
  assert.equal(await page.getByRole('heading').innerText(), 'Which theme?');
  await page.getByRole('button', { name: /Confirm what to change/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.matches('.desk-plate'));
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sent), [['Theme', 'None of these, so nothing here is approved. Change this, then ask me again: B but bolder', 'None of these: B but bolder']]);
});

test('Esc gives the keys back to the question, and Cancel takes the answer back', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const more = page.getByRole('button', { name: 'Something else…' });
  await ready(more);
  await more.click();
  await page.keyboard.type('softer');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.matches('.desk-plate'));
  await page.getByRole('button', { name: 'Decision 1: back to the options' }).click();
  await more.waitFor();
  assert.ok(await page.getByRole('button', { name: 'Pick an answer' }).isDisabled());
});

test('words on a yes or no go before the no: a failure keeps both, and a retry says them once', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByRole('heading'));
  const said = await page.evaluate(async () => {
    const log = [];
    const go = (name, fails) => async () => (log.push(fails ? `${name} failed` : name), fails && Promise.reject(new Error('away')));
    const one = (say, no) => window.noWithWords('k', 'smaller', go('words', say), go('no', no)).catch(() => {});
    await one(true, false);
    await one(false, true);
    await one(false, false);
    return log;
  });
  assert.deepEqual(said, ['words failed', 'words', 'no failed', 'no']);
});

test('something to do, with nothing to pick, is up and takes your words', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: [() => (window.only = true)] });
  const box = page.locator('.desk-plate').getByRole('textbox');
  await ready(box);
  assert.equal(await page.getByRole('button', { name: 'Something else…' }).count(), 0);
  await box.fill('It works');
  await box.press('Enter');
  await page.waitForFunction(() => window.sent.length, null, { timeout: 10_000 });
  assert.deepEqual((await page.evaluate(() => window.sent))[0].slice(0, 2), ['Try it', 'It works']);
});

test('More context is on every question of the lead, with or without choices, and not on a yes or no to merge', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE.replaceAll('askedAt: 0, q:', 'askedAt: 0, ...(name === "Size" ? { ask: { n: 1, ask: { what: "merge", pr: 1 } } } : { question: { name, text, options: [] } }), q:'));
  const more = page.getByRole('button', { name: 'More context', exact: true });
  // The keys are the question's once it has the focus, which each one takes a frame to get.
  const held = (name) => page.waitForFunction((name) => document.activeElement?.matches(`.desk-plate[aria-label="${name}"]`), name);
  await ready(more);
  await held('Theme');
  await page.keyboard.press('B');
  await page.keyboard.press('ArrowRight');
  await held('Size');
  assert.equal(await more.count(), 0);
  await page.keyboard.press('ArrowLeft');
  await more.waitFor();
  assert.equal(await page.getByRole('radio', { checked: true }).count(), 1);
});
