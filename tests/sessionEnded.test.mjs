// Resume in an ended thread's terminal: every press is answered, and one that
// doesn't come off says why and can be pressed again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, pause, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement as h, useState } from "react";
import { SessionEnded, useResume } from "${src}components/SessionEnded.tsx";
window.asked = 0; window.anew = 0; window.read = 0;
function Pane() {
  const [id, setId] = useState("a");
  const [exited, setExited] = useState(0);
  const resume = useResume(id, () => (window.asked++, new Promise((ok, no) => Object.assign(window, { ok, no }))), () => window.anew++);
  window.open = (to) => flushSync(() => setId(to));
  window.heard = () => flushSync(() => (setExited(undefined), resume.heard()));
  window.ended = (code) => flushSync(() => (setExited(code), resume.ended(code)));
  window.refused = (why) => flushSync(() => resume.refused(why));
  return h(SessionEnded, { exited, resume, onRead: () => window.read++ });
}
createRoot(document.getElementById("root")).render(h(Pane));
`;
const says = (page) => () => page.locator('.pane-exit').innerText().then((s) => s.replace(/\s+/g, ' ').trim());
const get = (page, k) => page.evaluate((k) => window[k], k);

test('Resume says it is starting until the session is heard from, and asks once', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByText('Resume session'));
  await page.getByText('Read the chat').click();
  assert.equal(await get(page, 'read'), 1);
  await page.getByText('Resume session').click();
  await until(says(page), /Starting it again….*Starting…/);
  assert.equal(await page.getByRole('button', { name: 'Starting…' }).isDisabled(), true);
  assert.equal(await get(page, 'asked'), 1);
  await page.evaluate(() => window.ok());
  // Taken by nebula, but nothing has come from it: the pane opens it anew.
  await until(() => get(page, 'anew'), 1);
  assert.match(await says(page)(), /Starting it again/);
  await page.evaluate(() => window.heard());
  await page.locator('.pane-exit').waitFor({ state: 'detached' });
});

test('one that fails says why, and can be tried again', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByText('Resume session'));
  await page.getByText('Resume session').click();
  await page.evaluate(() => window.no(new Error('its checkout is gone.')));
  await until(says(page), /Couldn't start it: its checkout is gone\..*Try again/);
  await page.getByText('Try again').click();
  await until(() => get(page, 'asked'), 2);
  await page.evaluate(() => window.refused('claude is not installed'));
  await until(says(page), /Couldn't start it: claude is not installed\./);
  // Heard from, then gone again at once.
  await page.getByText('Try again').click();
  await page.evaluate(() => window.heard());
  await page.evaluate(() => window.ended(1));
  await until(says(page), /it ended again straight away, with code 1/);
});

test("another thread's failed start isn't this one's", { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByText('Resume session'));
  await page.getByText('Resume session').click();
  await page.evaluate(() => window.open('b'));
  await until(says(page), /This session has ended\..*Resume session/);
  await page.evaluate(() => window.no(new Error('late')));
  await pause(page, 200);
  assert.match(await says(page)(), /This session has ended/);
});
