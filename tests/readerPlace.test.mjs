// A thread opens where you were reading it. Its last reply is drawn short and
// then grows, so the place isn't there yet on the first try: in a real
// browser, whose own scrolling while rows grow is half of what goes wrong.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const page$ = (last) => `
import { createRoot } from "react-dom/client";
import { createElement as h, useEffect, useRef, useState } from "react";
import { useReaderScroll } from "${src}components/reader/useReaderScroll.ts";
const entries = [0, 1].map((n) => ({ n, kind: "claude", text: "x", at: 1, steps: [] }));
function Reader() {
  const [tall, setTall] = useState(200);
  useEffect(() => void setTimeout(() => setTall(${last}), 150), []);
  const r = useReaderScroll({ agentId: "a", thread: "a", entries, bubbles: true, away: useRef(false), place: { n: 1, offset: 400 } });
  window.stick = r.stick;
  return h("div", { id: "box", ref: r.scroller, onScroll: r.onScroll, ...r.inputs, style: { height: 300, overflowY: "auto", position: "relative" } },
    h("div", { className: "rd-col", style: { display: "block" } },
      h("div", { "data-n": 0, style: { height: 1000 } }),
      h("div", { "data-n": 1, style: { height: tall } }, h("div", { style: { height: tall } }))));
}
createRoot(document.getElementById("root")).render(h(Reader));
`;

const after = async (t, last) => {
  const { page, ready } = await openPage(t, page$(last));
  await ready(page.locator('#box'));
  await page.waitForTimeout(1900);
  return page.evaluate(() => ({ top: document.getElementById('box').scrollTop, following: window.stick.current }));
};

test('a reply that grows after it is drawn opens where you were reading', { timeout: 90_000 }, async (t) => {
  assert.deepEqual(await after(t, 1200), { top: 1400, following: false });
});

test('a reply that stays too short for the place follows the end again', { timeout: 90_000 }, async (t) => {
  assert.deepEqual(await after(t, 250), { top: 950, following: true });
});
