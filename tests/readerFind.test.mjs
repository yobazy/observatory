// Find in the thread (⌘F), in a real browser: where typing goes, where it
// starts, where closing it leaves you, and how much of it is drawn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

// Sixty messages, the first forty folded away until Find opens. Each says
// "mockup" once and "m" a hundred times.
const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useRef, useState } from "react";
import { useReaderScroll } from "${src}components/reader/useReaderScroll.ts";
import { useReaderKeys } from "${src}components/reader/useReaderKeys.ts";
import { useFind } from "${src}components/reader/useFind.ts";
import { ReaderFind } from "${src}components/ReaderFind.tsx";
import { BackToPlace } from "${src}components/reader/BackToPlace.tsx";
import "${src}styles.css";
const entries = Array.from({ length: 60 }, (_, n) => ({ n, kind: "claude", text: "x", at: 1, steps: [] }));
const block = { display: "block", margin: 0, padding: 0, maxWidth: "none", minHeight: 0 };
const none = () => {};
function Reader() {
  const reader = useRef(null);
  const reply = useRef(null);
  const [unfolded, setUnfolded] = useState(false);
  const scroll = useReaderScroll({ agentId: "a", thread: "a", entries, bubbles: true, away: useRef(false), place: null });
  window.stick = scroll.stick;
  const foldTo = unfolded ? null : 40;
  const find = useFind({ agentId: "a", entries, foldTo, setUnfolded, scroll });
  useReaderKeys({ agent: { id: "a", status: "finished" }, reader, scroller: scroll.scroller, box: reply, finder: find.box, closeFind: () => find.close(true), leaveEnd: scroll.leaveEnd,
    sheetOpen: false, folded: !unfolded, waiting: false, find: find.open, unfold: none, unfoldAll: none, toBottom: scroll.toBottom, send: none, goNext: none });
  return h("div", { ref: reader, className: "reader", style: block },
    find.finding && h(ReaderFind, { find, scroll, version: entries }),
    h("div", { id: "box", tabIndex: -1, ref: scroll.scroller, onScroll: scroll.onScroll, ...scroll.inputs, style: { height: 300, overflowY: "auto", position: "relative" } },
      h("div", { className: "rd-col", style: block },
        entries.filter((e) => foldTo === null || e.n >= foldTo).map((e) => h("div", { key: e.n, "data-n": e.n, style: { height: 200, overflow: "hidden" } }, "mockup " + e.n + " m".repeat(99))))),
    scroll.left && !find.finding && h(BackToPlace, { onBack: scroll.goBack, onStay: scroll.forgetPlace }),
    h("button", { id: "pick", onClick: () => { scroll.leavePlace(); scroll.leaveEnd(); scroll.setTop(0); } }, "pick"),
    h("button", { id: "latest", onClick: () => scroll.toBottom("auto") }, "latest"),
    h("textarea", { id: "reply", ref: reply }));
}
createRoot(document.getElementById("root")).render(h(Reader));
`;

const openThread = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#box [data-n="59"]'));
  await page.locator('#box').focus();
  return page;
};
/** Scrolled by hand to 50px into message 45. */
const readAt45 = async (page) => {
  await page.locator('#box').hover();
  // The wheel can land late on a slow machine, and would move the place set after it.
  const end = await page.evaluate(() => document.getElementById('box').scrollTop);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((to) => document.getElementById('box').scrollTop <= to, end - 100);
  await page.evaluate(() => (document.getElementById('box').scrollTop = 5 * 200 + 50));
  await page.waitForTimeout(100);
};
const where = (page) =>
  page.evaluate(() => {
    const top = document.getElementById('box').getBoundingClientRect().top;
    const row = [...document.querySelectorAll('#box [data-n]')].find((r) => r.getBoundingClientRect().bottom > top);
    return { n: Number(row.dataset.n), into: Math.round(top - row.getBoundingClientRect().top) };
  });
const typed = (page) => page.evaluate(() => ({ find: document.querySelector('.rd-find input')?.value ?? null, reply: document.getElementById('reply').value }));
/** The pill itself, not the copy that fades out as it goes. */
const backPill = (page) => page.locator('.rd-back:not([data-ghost])').getByText('Back to my place');
const count = (page) => page.locator('.rd-find-count').textContent();

test('with Find open, typing goes to it until you go to the reply box', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('que');
  await page.locator('#box').click({ position: { x: 20, y: 200 } });
  await page.keyboard.type('ry');
  assert.deepEqual(await typed(page), { find: 'query', reply: '' });
  // ⌘F again from the thread: back in its box, the words selected.
  await page.locator('#box').click({ position: { x: 20, y: 200 } });
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('mockup');
  await page.waitForTimeout(100);
  await page.getByLabel('Next match').click();
  await page.keyboard.type(' 5');
  assert.deepEqual(await typed(page), { find: 'mockup 5', reply: '' });
  await page.locator('#reply').click();
  await page.keyboard.type('hi');
  assert.deepEqual(await typed(page), { find: 'mockup 5', reply: 'hi' });
});

test('Find starts from where you are, and Esc goes back there', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await readAt45(page);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
  await page.keyboard.press('Meta+f');
  await page.waitForTimeout(100);
  // Forty more messages above, and the same one at the top.
  assert.deepEqual(await where(page), { n: 45, into: 50 });
  await page.keyboard.type('mockup');
  await page.waitForTimeout(200);
  // Message 45's own is above the view, so message 46's, the 47th of them.
  assert.equal(await count(page), '47 of 60');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  assert.equal(await count(page), '55 of 60');
  assert.notEqual((await where(page)).n, 45);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
  assert.equal((await typed(page)).find, null);
});

test('× closes Find and leaves you at the match', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('mockup 7');
  await page.waitForTimeout(200);
  const at = await where(page);
  assert.equal(at.n, 6);
  await page.getByLabel('Close find').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), at);
});

test('Esc takes a reader who was following the end back to following it', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('mockup 7');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.stick.current), false);
  await page.locator('#box').click({ position: { x: 20, y: 200 } });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('box'); return [window.stick.current, b.scrollHeight - b.clientHeight - b.scrollTop]; }), [true, 0]);
});

test('Find counts every match but draws only those near the view, and keeps up as it scrolls', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('m');
  await page.waitForTimeout(200);
  assert.match(await count(page), /of 6000$/);
  const drawn = () => page.evaluate(() => { const r = [...CSS.highlights.get('rd-find')]; return { some: r.length > 0, few: r.length <= 600, rows: [...new Set(r.map((x) => Number(x.startContainer.parentElement.dataset.n)))] }; });
  assert.deepEqual(await drawn(), { some: true, few: true, rows: [57, 58, 59] });
  await page.evaluate(() => (document.getElementById('box').scrollTop = 20 * 200));
  await page.waitForTimeout(200);
  assert.deepEqual(await drawn(), { some: true, few: true, rows: [18, 19, 20, 21, 22] });
});

test('Back to my place returns you after a jump to the latest, and × in Find offers it too', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  const back = backPill(page);
  await readAt45(page);
  assert.equal(await back.count(), 0);
  await page.locator('#latest').click();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.stick.current), true);
  await back.click();
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
  assert.equal(await page.evaluate(() => window.stick.current), false);
  assert.equal(await back.count(), 0);
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('mockup 7');
  await page.waitForTimeout(200);
  await page.getByLabel('Close find').click();
  await back.click();
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
});

test('Back to my place goes once you scroll there yourself, and never shows from the end', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  const back = backPill(page);
  await page.locator('#latest').click();
  assert.equal(await back.count(), 0);
  await readAt45(page);
  await page.locator('#latest').click();
  await page.waitForTimeout(100);
  assert.equal(await back.count(), 1);
  await page.locator('#box').hover();
  for (let i = 0; i < 26; i++) await page.mouse.wheel(0, -100), await page.waitForTimeout(20);
  await back.waitFor({ state: 'detached', timeout: 20_000 });
});

test('Back to my place keeps the first place through a nudge at the end and another jump', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await readAt45(page);
  await page.locator('#latest').click();
  await page.locator('#box').hover();
  await page.mouse.wheel(0, 50);
  await page.waitForTimeout(100);
  await page.locator('#pick').click();
  await page.locator('#latest').click();
  await backPill(page).click();
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
});

test('× in Find offers no way back when you never left, and the pill fades as it goes', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await readAt45(page);
  await page.keyboard.press('Meta+f');
  await page.waitForTimeout(100);
  await page.getByLabel('Close find').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await where(page), { n: 45, into: 50 });
  assert.equal(await backPill(page).count(), 0);
  await page.locator('#latest').click();
  await backPill(page).waitFor();
  // Clicked and read in one go: the copy lasts only the length of its exit.
  const ghost = await page.evaluate(async () => {
    document.querySelector('.rd-back [aria-label="Stay here"]').click();
    await new Promise(requestAnimationFrame);
    return !!document.querySelector('.rd-back[data-ghost][inert]');
  });
  assert.equal(ghost, true);
  await page.locator('.rd-back').waitFor({ state: 'detached', timeout: 20_000 });
});
