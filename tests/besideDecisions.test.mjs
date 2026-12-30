// The list beside Decisions: the Inbox, whichever page you left it on, with
// ⌘B its own choice there and the lit row the card you're on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h, useRef } from "react";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { onCard, useLitThread } from "${src}nebula/litThread.ts";
import { useListHidden } from "${src}components/useListHidden.ts";
let set;
function App() {
  const app = useRef(null);
  const [hidden, setHidden] = useListHidden(app, useAppState().view === "inbox");
  set = setHidden;
  return h("div", { id: "app", ref: app }, JSON.stringify([hidden, useLitThread()]));
}
window.go = (view) => flushSync(() => setState({ view }));
window.toggle = () => flushSync(() => set((h) => !h));
// As a page picked from the rail does: Decisions closes and the list shows.
window.pick = () => flushSync(() => (setState({ view: "sessions" }), set(false)));
window.card = (id) => flushSync(() => onCard(id));
setState({ view: "sessions", selectedSession: { Agent: "open" } });
createRoot(document.getElementById("root")).render(h(App));
`;

test('the list stays beside Decisions, hiding it there is kept there, and the card lights its row', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#app'));
  const does = async (name, arg) => {
    await page.evaluate(([name, arg]) => window[name](arg), [name, arg]);
    return JSON.parse(await page.locator('#app').innerText());
  };
  assert.deepEqual(await does('go', 'inbox'), [false, null]);
  assert.deepEqual(await does('card', 'asks'), [false, 'asks']);
  assert.deepEqual(await does('toggle'), [true, 'asks']);
  assert.deepEqual(await does('go', 'sessions'), [false, 'open'], 'the other pages keep theirs');
  assert.deepEqual(await does('go', 'inbox'), [true, 'asks'], 'Decisions keeps its own');
  assert.deepEqual(await does('pick'), [false, 'open']);
  assert.deepEqual(await does('go', 'inbox'), [true, 'asks'], 'picking a page changes that page');
});

test('with the list hidden everywhere and no choice made there, Decisions has the page', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('#app'));
  await page.evaluate(() => window.toggle());
  await page.evaluate(() => window.go('inbox'));
  assert.equal(await page.locator('#app').innerText(), '[true,null]');
});

test("on Fluid Home, which lies over the list, ⌘B brings the list up instead of hiding it unseen", { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE.replace('=== "inbox");', '=== "inbox", useAppState().view === "home");'));
  await ready(page.locator('#app'));
  await page.evaluate(() => window.go('home'));
  await page.evaluate(() => window.toggle());
  assert.equal(await page.locator('#app').innerText(), '[false,"open"]');
  // On the list's own page it hides it, as ever.
  await page.evaluate(() => window.toggle());
  assert.equal(await page.locator('#app').innerText(), '[true,"open"]');
});
