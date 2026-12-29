// A thread opens where you were reading it. Its last reply is drawn short and
// then grows, so the place isn't there yet on the first try: in a real
// browser, whose own scrolling while rows grow is half of what goes wrong.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawn, openPage, pause, src, until } from './support/page.mjs';

// The app's own column, with its text size on it. The last reply opens on the
// glide the real one does, so a measure that counts it is off too.
const page$ = (last, { size = "", place = { n: 1, offset: 400 }, since = false, first = 200, busy = 0 } = {}) => `
import { createRoot } from "react-dom/client";
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReaderScroll } from "${src}components/reader/useReaderScroll.ts";
import { readingAt } from "${src}nebula/readingPosition.ts";
import "${src}styles.css";
const entries = [0, 1].map((n) => ({ n, kind: "claude", text: "x", at: 1, steps: [] }));
const block = { display: "block", margin: 0, padding: 0, maxWidth: "none", minHeight: 0 };
function Reader({ place }) {
  const [tall, setTall] = useState(${first});
  const reply = useRef(null);
  useLayoutEffect(() => void reply.current.animate([{ transform: "translateY(-30px)" }, { transform: "none" }], 400), []);
  useEffect(() => {
    for (const end = performance.now() + ${busy}; performance.now() < end; );
    setTimeout(() => setTall(${last}), 150);
  }, []);
  useEffect(() => void (window.grown = tall === ${last}), [tall]);
  const r = useReaderScroll({ agentId: "a", thread: "a", entries, bubbles: true, away: useRef(false), place });
  window.stick = r.stick;
  return h("div", { id: "box", ref: r.scroller, onScroll: r.onScroll, ...r.inputs, style: { height: 300, overflowY: "auto", position: "relative" } },
    h("div", { className: "rd-col", style: block },
      h("div", { "data-n": 0, style: { height: 10000 } }),
      ${since ? 'h("div", { className: "rd-since", style: { ...block, height: 20 } }),' : ''}
      h("div", { "data-n": 1, ref: reply, style: { height: tall } })));
}
const root = createRoot(document.getElementById("root"));
const show = (place) => root.render(h("div", { className: "reader ${size ? `is-text-${size}` : ""}", style: block }, place && h(Reader, { place })));
window.close = () => (window.grown = false, show(null));
window.saved = () => readingAt("a");
window.reopen = () => show(readingAt("a"));
root.render(h("div", { className: "reader ${size ? `is-text-${size}` : ""}", style: block }, h(Reader, { place: ${JSON.stringify(place)} })));
`;

const look = (page, row = '[data-n="1"]') =>
  page.evaluate((row) => {
    const box = document.getElementById('box');
    const reply = box.querySelector(row);
    return { into: Math.round(box.getBoundingClientRect().top - reply.getBoundingClientRect().top), following: window.stick.current };
  }, row);

/** Once the reply has grown and its place is no longer held (HOLD_MS, useReaderScroll.ts), so what moves it after that shows. */
const settled = async (page) => {
  await page.waitForFunction(() => window.grown);
  await drawn(page);
  await pause(page, 1900);
};
const after = async (t, last, o) => {
  const { page, ready } = await openPage(t, page$(last, o));
  await ready(page.locator('#box'));
  await settled(page);
  return page;
};

test('a reply that grows after it is drawn opens where you were reading', { timeout: 90_000 }, async (t) => {
  const page = await after(t, 1200);
  await until(() => look(page), { into: 400, following: false });
});

test('it does on a machine too busy to draw it for longer than the place is held', { timeout: 90_000 }, async (t) => {
  const page = await after(t, 1200, { busy: 1800 });
  await until(() => look(page), { into: 400, following: false });
});

test('a reply that stays too short for the place follows the end again', { timeout: 90_000 }, async (t) => {
  // The end of a 250px reply in a 300px view.
  const page = await after(t, 250);
  await until(() => look(page), { into: -50, following: true });
});

for (const size of ['small', 'large'])
  test(`with the text size on ${size}, a thread opens where you were, visit after visit`, { timeout: 90_000 }, async (t) => {
    const page = await after(t, 1200, { size });
    await until(() => look(page), { into: 400, following: false });
    for (let visit = 0; visit < 2; visit++) {
      await page.evaluate(() => window.close());
      await page.locator('#box').waitFor({ state: 'detached' });
      assert.equal(Math.round(await page.evaluate(() => window.saved().offset)), 400);
      await page.evaluate(() => window.reopen());
      await settled(page);
      await until(() => look(page), { into: 400, following: false });
    }
  });

test('with the text size on small, new messages open at their start', { timeout: 90_000 }, async (t) => {
  const page = await after(t, 1200, { size: 'small', since: true, place: null, first: 1200 });
  // Just under the view's top.
  await until(() => look(page, '.rd-since'), { into: -24, following: false });
});
