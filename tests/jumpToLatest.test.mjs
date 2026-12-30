// Jump to latest: a long reply is read from its start, then its end.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawn, openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useRef } from "react";
import { useReaderScroll } from "${src}components/reader/useReaderScroll.ts";
import "${src}styles.css";
const entries = Array.from({ length: 6 }, (_, n) => ({ n, kind: "claude", text: "x", at: 1, steps: [] }));
const block = { display: "block", margin: 0, padding: 0, maxWidth: "none", minHeight: 0 };
const last = window.last ?? 900;
function Reader() {
  const scroll = useReaderScroll({ agentId: "a", thread: "a", entries, bubbles: true, away: useRef(false), place: null });
  window.start = () => scroll.latestStart();
  return h("div", { id: "box", ref: scroll.scroller, onScroll: scroll.onScroll, ...scroll.inputs, style: { height: 300, overflowY: "auto", position: "relative" } },
    h("div", { className: "rd-col", style: block }, entries.map((e) => h("div", { key: e.n, "data-n": e.n, className: "rd-reply", style: { ...block, height: e.n === 5 ? last : 200, overflow: "hidden" } }, "reply " + e.n))));
}
createRoot(document.getElementById("root")).render(h(Reader));
`;
const startFrom = async (page, top) => {
  await page.evaluate((top) => (document.getElementById('box').scrollTop = top), top);
  await drawn(page);
  return page.evaluate(() => window.start());
};

test('from further up, it goes to the start of a reply that is longer than the view', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#box [data-n="5"]'));
  assert.equal(await startFrom(page, 0), 5);
  assert.equal(await startFrom(page, 1000), null, 'there already: the end next');
  assert.equal(await startFrom(page, 1300), null, 'part way through it');
});

test('a reply that fits goes straight to the end', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: [() => (window.last = 200)] });
  await ready(page.locator('#box [data-n="5"]'));
  assert.equal(await startFrom(page, 0), null);
});
