// A card with several questions in Decisions (InboxItem.tsx), with real keys in
// a real browser: which question a key answers, and what it leaves alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, useRef, useState } from "react";
import { InboxItem } from "${src}components/InboxItem.tsx";
import { readCard } from "${src}nebula/replycard.ts";
const card = readCard("**Ready.**\\n\\n**Needs you**\\n1. First? A One · B Two\\n2. Second? A Red · B Blue\\n3. Third? A Up · B Down\\n\\nI'd pick 1A, 2A, 3A.");
// As a lead asks one with no letters (leadWaiting.ts).
card.asks.push({ n: 4, text: "Fourth?", options: [], own: true });
const agent = { id: "a1", name: "agent-1", kind: "claude", status: "finished", alive: true, worktree_id: "w", status_changed_at: 1 };
const waiting = { agent, card, n: 5, asked: null, prompt: false, earlier: [] };
window.sent = [];
function Page() {
  const [answer, set] = useState({ picks: {}, draft: "", back: {}, changed: [] });
  window.answers = answer.picks;
  const handler = useRef(null), laterButton = useRef(null);
  handler.current = null;
  const heard = useRef(null);
  if (!heard.current) {
    heard.current = true;
    // As Inbox.tsx hears them: not while typing, nor on a button, nor held down.
    window.addEventListener("keydown", (e) => {
      if (e.repeat || e.target.matches("textarea, input") || (e.key === "Enter" && e.target.matches("button"))) return;
      if (handler.current?.(e)) e.preventDefault();
    });
  }
  const no = () => {};
  return createElement(InboxItem, {
    keys: { focused: true, held: false, handler, later: null, back: false, onLater: no, laterButton }, onFocus: no, waiting, project: "p", branch: "b", root: "", leaving: false,
    answer, onAnswer: set, checkFresh: async () => [], onHeldBack: no, onMovedOn: no, claim: () => true, release: no, onSendAll: no, out: undefined,
    onDeliver: (a, text) => window.sent.push(text), onSent: no, onGone: no,
  });
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;

const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const at = page.locator('.stage-q');
  await ready(at);
  const k = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
    // Past the look at a pick and the guard on a key pressed twice.
    await page.waitForTimeout(750);
  };
  return { page, k, on: () => at.textContent(), picks: () => page.evaluate(() => Object.fromEntries(Object.entries(window.answers).filter(([, v]) => v))), sent: () => page.evaluate(() => window.sent) };
};
const T = { timeout: 90_000 };

test('a letter answers the question on screen, not the one whose number was pressed before', T, async (t) => {
  const { page, k, on, picks } = await open(t);
  await k('2');
  await page.getByRole('radio', { name: /Red/ }).click();
  await page.waitForTimeout(750);
  assert.equal(await on(), 'Third?');
  await k('b');
  assert.deepEqual(await picks(), { 2: 'A', 3: 'B' });
});

test('a number, then an arrow, then a letter answers where the arrow went', T, async (t) => {
  const { k, picks } = await open(t);
  await k('1', 'ArrowRight');
  await k('b');
  assert.deepEqual(await picks(), { 2: 'B' });
});

test('r fills in what is open, and leaves your own words and picks', T, async (t) => {
  const { page, k, picks } = await open(t);
  await k('2');
  await k('n');
  await page.keyboard.type('green');
  await page.getByRole('button', { name: 'Go ahead with this' }).click();
  await k('1');
  await k('b');
  await k('3');
  await k('r');
  assert.deepEqual(await picks(), { 1: 'B', 2: 'green', 3: 'A' });
});

test('the same letter twice at once is one pick', T, async (t) => {
  const { k, picks } = await open(t);
  await k('a', 'a');
  assert.deepEqual(await picks(), { 1: 'A' });
});

test('a question with no options takes n, your words and Enter', T, async (t) => {
  const { page, k, on, picks } = await open(t);
  await k('4');
  await k('n');
  await page.keyboard.type('Tax summary');
  await k('Enter');
  assert.deepEqual([await picks(), await on()], [{ 4: 'Tax summary' }, 'First?']);
});

test('Enter twice on Next stops at your answers, and one more sends them', T, async (t) => {
  const { page, k, sent } = await open(t);
  await k('a');
  await k('a');
  await k('a');
  await k('n');
  await page.keyboard.type('Tax');
  await page.getByRole('button', { name: 'Next' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(750);
  assert.deepEqual(await sent(), []);
  await k('Enter');
  assert.deepEqual(await sent(), ['1 A, 2 A, 3 A\n4: Tax']);
});

test('a click that lands on Send just after Next does not send', T, async (t) => {
  const { page, k, sent } = await open(t);
  await k('a');
  await k('a');
  await k('a');
  await k('n');
  await page.keyboard.type('Tax');
  await page.evaluate(async () => {
    const press = () => document.querySelector('.inbox-compose .btn-primary').click();
    press();
    press();
  });
  assert.deepEqual(await sent(), []);
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Send 4 answers' }).click();
  assert.equal((await sent()).length, 1);
});

test('a number waits only a moment for its letter', T, async (t) => {
  const { page, k, picks } = await open(t);
  await k('1');
  await page.waitForTimeout(1500);
  await k('Enter');
  // On its own, Enter takes every recommendation; just after a number, that question's.
  assert.deepEqual(await picks(), { 1: 'A', 2: 'A', 3: 'A' });
});

test('a card with nothing to pick, only something to do, comes up and takes a reply', T, async (t) => {
  const { page, ready } = await openPage(t, PAGE.replace(/readCard\(.*\);/, 'readCard("**Ready to try.**\\n\\n**Needs you**\\n\\nRun it on the Mac and tell me what you see.");').replace(/card\.asks\.push.*/, ''));
  const box = page.getByRole('textbox', { name: 'Reply to agent-1' });
  await ready(box);
  await box.fill('It works');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForFunction(() => window.sent.length, null, { timeout: 10_000 });
  assert.deepEqual(await page.evaluate(() => window.sent), ['It works']);
});
