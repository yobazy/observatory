// Threads, Inbox and Chats share one scroller, and Decisions takes it down.
// Each list has to come back where it was left, in a real browser's scrolling.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, pause, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { ListPlace, useListQuery } from "${src}components/ListPlace.tsx";
import { getState, setState } from "${src}nebula/store.ts";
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
  // As ⌘K does: the list shows and the tag is set in one go.
  window.pickTag = (tagFilter) => flushSync(() => (setAt({ page: "threads", shown: true }), setState({ view: "sessions", tagFilter })));
  window.tag = () => getState().tagFilter;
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

test('a tag picked in ⌘K while on Decisions replaces the filter kept from before', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#box'));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const settled = async (tag) => {
    const both = () => page.evaluate(() => [window.query, window.tag()]);
    await until(both, [`#${tag}`, tag]);
    // Long enough for them to take turns, which they don't.
    await pause(page, 300);
    assert.deepEqual(errors, []);
    assert.deepEqual(await both(), [`#${tag}`, tag]);
  };
  await page.evaluate(() => window.type('#a'));
  await settled('a');
  // The two used to take turns until the whole window gave up.
  await page.evaluate(() => window.away('inbox'));
  await page.evaluate(() => window.pickTag('b')).catch((e) => errors.push(e.message));
  await settled('b');

  await page.evaluate(() => window.away('inbox'));
  await page.evaluate(() => window.pickTag('b'));
  await settled('b');
  // Plain words give way too. With nothing picked, what was there comes back.
  await page.evaluate(() => window.type('billing'));
  await page.evaluate(() => window.away('inbox'));
  await page.evaluate(() => window.pickTag('c'));
  await settled('c');
  await page.evaluate(() => window.away('inbox'));
  await page.evaluate(() => window.show('threads'));
  await settled('c');
});
