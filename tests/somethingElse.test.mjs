// "Something else…" on a decision in Decisions (CardAsks.tsx), with real keys
// in a real browser: what you write is kept as the answer it will send.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, useState } from "react";
import { AskRow } from "${src}components/CardAsks.tsx";
const ask = { n: 1, text: "Which one?", options: [{ letter: "A", label: "Dark" }, { letter: "B", label: "Light" }] };
function Page() {
  const [pick, set] = useState("");
  window.answer = pick;
  // As a card keeps them: the same pick again takes it back.
  return createElement(AskRow, { ask, live: true, sent: false, pick, pictures: {}, onPick: (n, v) => set((was) => (was === v ? "" : v)), onConfirm: () => {} });
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;

const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const more = page.getByRole('button', { name: 'Something else…' });
  await ready(more);
  return { page, more, answer: () => page.evaluate(() => window.answer) };
};

test('what should change is asked for, approves nothing, and Cancel goes back to the options', { timeout: 90_000 }, async (t) => {
  const { page, more, answer } = await open(t);
  // The box has the keys at once: a frame later, the first letters are lost.
  assert.equal(await more.evaluate((b) => (b.click(), document.activeElement?.tagName)), 'TEXTAREA');
  assert.equal(await answer(), 'decline');
  await page.keyboard.type('Dark, but softer');
  assert.equal(await answer(), 'None of these, so nothing here is approved. Change this, then ask me again: Dark, but softer');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BODY');
  await page.getByRole('button', { name: 'Decision 1: back to the options' }).click();
  assert.equal(await answer(), '');
  await more.waitFor();
});

test('as an answer to go ahead with, it is your own words, and back', { timeout: 90_000 }, async (t) => {
  const { page, more, answer } = await open(t);
  await more.click();
  await page.keyboard.type('Use blue');
  await page.getByRole('button', { name: 'Go ahead with this' }).click();
  assert.equal(await answer(), 'Use blue');
  // Pressed again, it stays.
  await page.getByRole('button', { name: 'Go ahead with this' }).click();
  assert.equal(await answer(), 'Use blue');
  await page.getByRole('button', { name: 'Change it, then ask me again' }).click();
  assert.match(await answer(), /ask me again: Use blue$/);
});

test('a longer answer that starts with a letter never picks that option on the way', { timeout: 90_000 }, async (t) => {
  const { page, more, answer } = await open(t);
  await more.click();
  await page.getByRole('button', { name: 'Go ahead with this' }).click();
  await page.getByRole('textbox').focus();
  await page.keyboard.type('A');
  assert.equal(await answer(), 'decline');
  await page.keyboard.type(' warmer one');
  assert.equal(await answer(), 'A warmer one');
});

test('picking an option puts it away', { timeout: 90_000 }, async (t) => {
  const { page, more, answer } = await open(t);
  await more.click();
  await page.keyboard.type('softer');
  await page.getByRole('radio', { name: /Light/ }).click();
  assert.equal(await answer(), 'B');
  await more.waitFor();
});
