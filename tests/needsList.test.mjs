import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backIn, needsList, saysDone, withBack } from '../src/nebula/needsList.ts';
import { CATCH_UP } from '../src/nebula/replycard.ts';
import { openPage, src, until } from './support/page.mjs';

const reply = (needs, end = '🟠 Keep open: waiting on you') => `**Moved along.**\n\n**Needs you**\n${needs}\n\n${end}`;
const talk = (...said) => said.map((text, i) => ({ n: i, kind: text.startsWith('you:') ? 'you' : 'claude', text: text.replace(/^you:\s*/, ''), at: 100 + i, steps: [] }));
const left = (...said) => needsList(talk(...said)).map((x) => x.text);

test('a question or a step you skip stays, whatever the replies after it say', () => {
  const asked = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  assert.deepEqual(left(asked, "you: what's next?", '**Tests pass.**'), ['Ship it?', '**Payments:** sign in']);
  assert.deepEqual(left(asked, 'you: 1 A', '**Shipped.**'), ['**Payments:** sign in']);
  // A newer reply's come first, and don't replace what you never got to.
  assert.deepEqual(left(asked, reply('1. **Logo:** pick a file')), ['**Logo:** pick a file', 'Ship it?', '**Payments:** sign in']);
});

test('asked again, only the newest asking is listed, however its aside changed', () => {
  assert.deepEqual(left(reply('1. **Domain (closes Jan 4):** tick the terms box'), 'you: later', reply('1. **Domain:** your email is in, click Next')), ['**Domain:** your email is in, click Next']);
});

test('steps written outside the numbered questions count; the reply\'s own bullets do not', () => {
  const both = reply('65. Where should it run?  A server · B cloud\n\n**Forms**\n1. **Photos:** tick the terms box\n\n**The roles**\n- 14 being scored');
  assert.deepEqual(left(both), ['Where should it run?', '**Photos:** tick the terms box']);
  assert.deepEqual(left(reply('- Sign in on pc — needs a terminal\n- Pick a name — your call')), ['Sign in on pc — needs a terminal', 'Pick a name — your call']);
  assert.deepEqual(left(reply('Nothing.')), []);
});

test('saying a step is done takes it off; anything less sure does not', () => {
  const step = '**Photos:** submit it, then say "Photos sent"';
  for (const yes of ['okay submitted photos. the other two', 'Photos sent', "I've signed Photos"]) assert.ok(saysDone(step, yes), yes);
  for (const no of ["I haven't submitted Photos", 'once Photos is sent, tell me', 'did you get Photos done?', "let's open Photos", 'done']) assert.ok(!saysDone(step, no), no);
  assert.ok(saysDone('Sign in, then say "signed in"', 'ok signed in'));
  assert.ok(!saysDone('Sign in, then say "signed in"', "I'm not signed in"));
  // A bare "done" is about the one step just asked.
  assert.deepEqual(left(reply('1. Sign in on pc'), 'you: done'), []);
  assert.deepEqual(left(reply('1. Sign in on pc\n2. Pick a file'), 'you: done').length, 2);
});

test('safe to close leaves no steps before it but keeps questions, and catching up starts over', () => {
  const asked = reply('1. Ship it?  A today · B Monday\n2. Sign in on pc');
  assert.deepEqual(left(asked, 'you: carry on', '**All done.**\n\n✅ Safe to close'), ['Ship it?']);
  assert.deepEqual(left(asked, `you: ${CATCH_UP}`, reply('1. Name?  A Nova · B Atlas')), ['Name?']);
});

test('an answer goes in the box once, and the last one picked wins', () => {
  const [x] = needsList(talk(reply('1. Ship it?  A today · B Monday'), 'you: hm'));
  const one = withBack('and tidy up', x, '1 A');
  assert.equal(one, 'and tidy up\nAbout your reply that starts "Moved along.": 1 A');
  assert.equal(backIn(one, x), 'A');
  assert.equal(backIn(withBack(one, x, '1 B'), x), 'B');
  assert.equal(withBack(one, x, '1 A'), 'and tidy up');
  assert.equal(backIn(withBack('', x, '1: decline'), x), 'decline');
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement as h, useState } from "react";
import { NeedsList } from "${src}components/reader/NeedsList.tsx";
import "${src}styles.css";
const entries = ${JSON.stringify(talk(reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in'), 'you: hm', '**Tests pass.**'))};
function Page() {
  const [draft, setDraft] = useState("");
  window.draft = draft;
  return h(NeedsList, { entries, thread: "a:s", latest: 2, picks: {}, onPick() {}, draft, onDraft: setDraft, onShow: (n) => (window.showed = n) });
}
createRoot(document.getElementById("root")).render(h(Page));
`;

test('the list answers, ticks off and undoes', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.getByText('Needs you · 2'));
  await page.locator('.rd-open > summary').click();
  await page.getByRole('button', { name: 'Answer' }).click();
  await page.getByRole('button', { name: 'B Monday' }).click();
  await until(() => page.evaluate(() => window.draft), 'About your reply that starts "Moved along.": 1 B');
  await page.getByRole('button', { name: 'Mark it done' }).click();
  await ready(page.getByText('Needs you · 1'));
  await page.getByRole('button', { name: 'Take it off the list' }).click();
  await ready(page.getByText('Needs you · nothing left'));
  await page.getByRole('button', { name: 'Undo' }).click();
  await ready(page.getByText('Needs you · 1'));
  await page.locator('.rd-need:not([data-ghost]) .rd-need-at').click();
  await until(() => page.evaluate(() => window.showed), 0);
});
