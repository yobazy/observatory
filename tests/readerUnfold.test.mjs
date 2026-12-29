// Scrolling up into a thread's earlier turns, in a real browser: they come in
// above you with no stop at the fold, and what you're reading doesn't move, as
// they come or as their pictures load.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawn, openPage, src, until } from './support/page.mjs';

// Thirty turns of a message and a reply, the last two open. Each reply that
// comes in grows by 100px a moment later, as a picture in it loads.
const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useEffect, useRef, useState } from "react";
import { useReaderScroll } from "${src}components/reader/useReaderScroll.ts";
import { useGlide } from "${src}components/useGlide.ts";
import { EarlierTurns, useUnfold } from "${src}components/useUnfold.tsx";
import { readPlan } from "${src}nebula/readmark.ts";
import "${src}styles.css";
const entries = Array.from({ length: 60 }, (_, n) => ({ n, kind: n % 2 ? "claude" : "you", text: "x", at: 1, steps: [] }));
const plan = readPlan(entries, null);
const block = { display: "block", margin: 0, padding: 0, maxWidth: "none", minHeight: 0 };
function Row({ n }) {
  const [tall, setTall] = useState(n >= 56 || n % 2 === 0 ? 300 : 200);
  useEffect(() => void setTimeout(() => setTall(300), 100), []);
  return h("div", { "data-n": n, "data-tall": tall, style: { height: tall } }, "message " + n);
}
function Reader() {
  const scroll = useReaderScroll({ agentId: "a", thread: "a", entries, bubbles: true, away: useRef(false), place: null });
  const { foldTo, turns, unfold, unfoldHere, setUnfolded, reach } = useUnfold({ ...scroll, entries, plan });
  useGlide(scroll.scroller, scroll.pin, true, "a", [foldTo]);
  window.open = () => { setUnfolded(true); scroll.leaveEnd(); scroll.scroller.current.scrollTop = 0; };
  // Reader.tsx's showReply, for a turn still folded away.
  window.pick = (n) => {
    unfoldHere();
    requestAnimationFrame(() => {
      scroll.leavePlace();
      scroll.leaveEnd();
      document.querySelector('[data-n="' + n + '"]').scrollIntoView({ block: "start" });
    });
  };
  window.back = scroll.goBack;
  window.left = scroll.left;
  return h("div", { className: "reader", style: block },
    h("div", { id: "box", className: "rd-scroll", ref: scroll.scroller, onScroll: (e) => { scroll.onScroll(e); reach(); }, ...scroll.inputs, onWheel: (e) => { scroll.inputs.onWheel(e); if (e.deltaY < 0) reach(true); }, style: { height: 300, overflowY: "auto", position: "relative" } },
      h("div", { className: "rd-col", style: block },
        foldTo !== null && h(EarlierTurns, { turns, onOpen: unfold }),
        entries.filter((e) => foldTo === null || e.n >= foldTo).map((e) => h(Row, { key: e.n, n: e.n })))));
}
createRoot(document.getElementById("root")).render(h(Reader));
`;

const openThread = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#box [data-n="59"]'));
  await page.locator('#box').hover();
  await drawn(page);
  return page;
};
const first = (page) => page.evaluate(() => Number(document.querySelector('#box [data-n]').dataset.n));
/** How far below the view's top a message is. */
const at = (page, n) => page.evaluate((n) => Math.round(document.querySelector(`#box [data-n="${n}"]`).getBoundingClientRect().top - document.getElementById('box').getBoundingClientRect().top), n);
const loaded = (page) => until(() => page.locator('#box [data-tall="200"]').count(), 0);

test('earlier turns come in as you scroll up to them, and what you read stays put', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  assert.equal(await first(page), 56);
  // 900px down, at the end: one turn of the wheel is near enough to the top.
  await page.mouse.wheel(0, -350);
  await until(() => first(page), 40);
  await loaded(page);
  await drawn(page);
  // The view was at 550px, in the second message (300px each).
  assert.equal(await at(page, 57), -250);
});

test('you can scroll up to the start of the thread without a stop', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  for (let i = 0; i < 100 && ((await first(page)) > 0 || (await at(page, 0)) < 0); i++) {
    await page.mouse.wheel(0, -400);
    await drawn(page);
  }
  await until(() => at(page, 0), 0);
  assert.equal(await page.locator('.rd-earlier').count(), 0);
});

test('going to the start of the thread stays there as the rest comes in', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.mouse.wheel(0, -100);
  await drawn(page);
  await page.evaluate(() => window.open());
  await until(() => first(page), 0);
  await loaded(page);
  await drawn(page);
  assert.equal(await at(page, 0), 0);
});

test('a turn of the wheel before the whole thread is drawn leaves none of it folded', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.evaluate(() => {
    window.open();
    document.getElementById('box').dispatchEvent(new WheelEvent('wheel', { deltaY: -50, bubbles: true }));
  });
  await until(() => first(page), 0);
  await loaded(page);
  await drawn(page);
  assert.equal(await at(page, 0), 0);
});

test('a frame before the whole thread is drawn does not hold the start in the wrong place', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.mouse.wheel(0, -100);
  await until(() => at(page, 59), 100);
  await drawn(page);
  await page.evaluate(() => {
    // The scroll has the view note its place in the same frame, right after.
    requestAnimationFrame(() => window.open());
    document.getElementById('box').dispatchEvent(new Event('scroll'));
  });
  await until(() => first(page), 0);
  await loaded(page);
  await drawn(page);
  assert.equal(await at(page, 0), 0);
});

test('picking a folded turn keeps the place you were reading to go back to', { timeout: 90_000 }, async (t) => {
  const page = await openThread(t);
  await page.mouse.wheel(0, -350);
  await until(() => first(page), 40);
  await loaded(page);
  await until(() => at(page, 57), -250);
  await page.evaluate(() => window.pick(10));
  await until(() => at(page, 10), 0);
  await until(() => page.evaluate(() => window.left && { n: window.left.n, offset: Math.round(window.left.offset) }), { n: 57, offset: 250 });
  await loaded(page);
  await page.evaluate(() => window.back());
  await until(() => at(page, 57), -250);
});
