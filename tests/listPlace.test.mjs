// Threads, Inbox and Chats share one scroller, and Decisions takes it down.
// Each list has to come back where it was left, in a real browser's scrolling.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { ListPlace, useListQuery } from "${src}components/ListPlace.tsx";
import { setState } from "${src}nebula/store.ts";
const tall = { threads: 3000, inbox: 900, chats: 100 };
function Column({ page }) {
  const [query, setQuery] = useListQuery();
  window.type = (q) => flushSync(() => setQuery(q));
  window.query = query;
  return h("div", { id: "box", style: { height: 300, overflowY: "auto" } }, h(ListPlace, { page }), h("div", { key: page, style: { height: tall[page] } }));
}
function App() {
  const [at, setAt] = useState({ page: "threads", shown: true });
  window.show = (page) => flushSync(() => setAt({ page, shown: true }));
  window.away = (view) => (setState({ view }), flushSync(() => setAt((a) => ({ ...a, shown: false }))));
  return at.shown && h(Column, { page: at.page });
}
createRoot(document.getElementById("root")).render(h(App));
`;

test('each list keeps its own scroll, and Decisions gives the list and its filter back', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#box'));
  const top = () => page.evaluate(() => document.getElementById('box').scrollTop);
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const show = async (list) => (await page.evaluate((l) => window.show(l), list), settle());
  const scroll = async (to) => (await page.evaluate((y) => (document.getElementById('box').scrollTop = y), to), settle());

  await scroll(1500);
  await show('inbox');
  assert.equal(await top(), 0);
  await scroll(200);
  await show('threads');
  assert.equal(await top(), 1500);
  // Chats is too short to scroll: the browser's own clamp isn't your scroll.
  await show('chats');
  await show('inbox');
  assert.equal(await top(), 200);

  await show('threads');
  await page.evaluate(() => window.type('billing'));
  await page.evaluate(() => window.away('inbox'));
  await show('threads');
  assert.equal(await top(), 1500);
  assert.equal(await page.evaluate(() => window.query), 'billing');

  // Hiding the list yourself drops the filter, as before.
  await page.evaluate(() => window.away('sessions'));
  await show('threads');
  assert.equal(await page.evaluate(() => window.query), '');
});
