// What's folded over the reply box (DockFold.tsx) in a real browser: it opens
// and shuts by steps, up to its tallest, and turns back from where it is.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { OpenDecisions } from "${src}components/reader/OpenDecisions.tsx";
const ask = (n) => ({ n, text: "Shut it down?", options: [{ letter: "A", label: "yes" }, { letter: "B", label: "leave it" }] });
const open = [1, 3, 5, 7, 9].map((entry) => ({ entry, quote: "Both are already gone", asks: [ask(1), ask(2)] }));
const root = createRoot(document.getElementById("root"));
const none = () => {};
window.show = (unfolded) => flushSync(() => root.render(createElement(OpenDecisions, { open, unfolded, onShow: none, onAnswer: none, onDismiss: none })));
window.show(false);
/** Its height along the way after \`act\`, by the animation's own clock, so a
 *  slow machine reads the same; \`upto\` stops it part of the way there. */
window.heights = async (act, upto = 1) => {
  const el = document.querySelector(".rd-open");
  const out = [el.offsetHeight];
  act();
  // React draws a press by the next frame.
  await new Promise((r) => setTimeout(r));
  const all = el.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSAnimation || a instanceof CSSTransition));
  for (const a of all) a.pause();
  const ms = Math.max(0, ...all.map((a) => a.effect.getTiming().duration));
  for (let at = 0; at <= upto + 0.001; at += 0.1) {
    for (const a of all) a.currentTime = Math.min(at * ms, a.effect.getTiming().duration - 0.01);
    out.push(el.offsetHeight);
  }
  if (upto === 1) {
    for (const a of all) a.finish();
    while (el.dataset.moving !== undefined) await new Promise((r) => setTimeout(r));
    out.push(el.offsetHeight);
  }
  return out;
};
`;

const open = async (t, reduced = false) => {
  const { page, ready } = await openPage(t, PAGE);
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page.getByText('10 earlier decisions still open'));
  await page.evaluate((css) => document.head.prepend(Object.assign(document.createElement('style'), { textContent: css })), readFileSync(`${src}styles.css`, 'utf8'));
  return page;
};
const press = (page) => page.evaluate(() => window.heights(() => document.querySelector('.rd-open > summary').click()));
const between = (all) => new Set(all.filter((h) => h > Math.min(...all) + 2 && h < Math.max(...all) - 2)).size;
const isOpen = (page) => page.locator('.rd-open').evaluate((el) => el.open);

test('it opens to its tallest and shuts by steps, and lets go of its content after', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const up = await press(page);
  assert.ok(between(up) >= 3, `it cut open: ${up}`);
  assert.ok(up.every((h, i) => !i || h >= up[i - 1] - 1), `it went back on the way: ${up}`);
  const cap = await page.evaluate(() => innerHeight * 0.4);
  assert.ok(Math.abs(up.at(-1) - cap) < 2, `${up.at(-1)} is not ${cap}`);
  const down = await press(page);
  assert.ok(between(down) >= 3, `it cut shut: ${down}`);
  assert.ok(down.every((h, i) => !i || h <= down[i - 1] + 1), `it showed again on the way: ${down}`);
  assert.equal(down.at(-1), up[0]);
  assert.equal(await isOpen(page), false);
});

test('pressed again mid-way, it turns back from where it is and stays open', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const tall = (await press(page)).at(-1);
  const [shutting, back] = await page.evaluate(async () => {
    const press = () => document.querySelector('.rd-open > summary').click();
    return [await window.heights(press, 0.3), await window.heights(press)];
  });
  assert.ok(shutting.at(-1) < tall, 'it had started to shut');
  assert.ok(Math.abs(back[1] - back[0]) <= 1, `it jumped: ${back}`);
  assert.equal(back.at(-1), tall);
  assert.equal(await isOpen(page), true);
  assert.equal(await page.locator('.rd-open > div').evaluate((el) => el.inert), false);
});

test('folded by the page, not a press, it moves the same way', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  assert.ok(between(await page.evaluate(() => window.heights(() => window.show(true)))) >= 3);
  assert.ok(between(await page.evaluate(() => window.heights(() => window.show(false)))) >= 3);
  assert.equal(await isOpen(page), false);
});

test('under Reduce motion its height never moves by steps', { timeout: 90_000 }, async (t) => {
  const page = await open(t, true);
  assert.equal(between(await press(page)), 0);
  assert.equal(await isOpen(page), true);
  assert.equal(between(await press(page)), 0);
  assert.equal(await isOpen(page), false);
});

test('Enter on its line opens it', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.locator('.rd-open > summary').focus();
  await page.keyboard.press('Enter');
  await page.getByText('Shut it down?').first().waitFor();
  assert.equal(await isOpen(page), true);
});
