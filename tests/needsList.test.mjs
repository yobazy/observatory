import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backIn, needsList, saysDone, withBack } from '../src/nebula/needsList.ts';
import { answerText, CATCH_UP, pointerText } from '../src/nebula/replycard.ts';
import { openDecisions } from '../src/nebula/openDecisions.ts';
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

test('a step answered by its number closes only when the words say it is done', () => {
  const asked = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  for (const no of ['not done yet', "I haven't signed in", 'will be done tomorrow', 'done?', 'havent signed in']) assert.deepEqual(left(asked, `you: 1 A\n2: ${no}`), ['**Payments:** sign in'], no);
  for (const yes of ['done', 'signed in, thank you']) assert.deepEqual(left(asked, `you: 1 A\n2: ${yes}`), [], yes);
  assert.equal(left(reply('1. Sign in on pc\n2. Pick a file'), 'you: 1: not done').length, 2);
  for (const no of ['Payments gets done tomorrow', 'Payments done wrong, fix it']) assert.ok(!saysDone('**Payments:** sign in', no), no);
  assert.ok(saysDone('**Payments:** sign in', 'Payments done'));
});

test('only a short plain statement closes a step, by name or by number', () => {
  const step = '**Payments:** sign in to the payments page';
  const no = ['I signed in to Payments but it says access denied', 'why was Payments added', 'was Payments added', 'Payments done, but it says error', 'Payments done. It says error', 'Payments done, no wait', 'I want Payments done', 'who signed in to Payments', 'Payments signed in with the wrong account', 'Payments half done', 'have Payments done by Friday'];
  for (const x of no) assert.ok(!saysDone(step, x), x);
  const yes = ['I signed in to Payments', "I've signed in to Payments", 'Payments is done now', 'okay done with Payments. next?', 'Payments: done', 'signed in to payments, thanks', 'signed in for Payments'];
  for (const x of yes) assert.ok(saysDone(step, x), x);
  const asked = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  for (const x of ['I signed in but it says error', 'done but the card was refused', 'signed in, says denied']) assert.deepEqual(left(asked, `you: 1 A\n2: ${x}`), ['**Payments:** sign in'], x);
});

test('a bare "done" is only about the one step of the reply you are answering', () => {
  const pay = '**Payments:** sign in';
  const asked = reply(`1. ${pay}`);
  assert.deepEqual(left(asked, 'you: fix the header first', '**Restart the dev server, then tell me.**', 'you: done'), [pay]);
  assert.deepEqual(left(asked, 'you: carry on', '**Did the pages load?**', 'you: yes, all done'), [pay]);
  assert.deepEqual(left(asked, 'you: the log says\nbuild ok\ndone'), [pay]);
  assert.deepEqual(left(asked, 'you: ```\ndone\n```\nwhat is this?'), [pay]);
  assert.deepEqual(left(asked, 'you: About your reply that starts "Something else"\n\ndone'), [pay]);
  assert.deepEqual(left(asked, `you: ${'line\n'.repeat(9)}Payments done`), [pay]);
  for (const yes of ['done', "done, what's next?", 'ok all done']) assert.deepEqual(left(asked, `you: ${yes}`), [], yes);
});

test('the words a step asks for close that step, not every one that asks for them', () => {
  const bare = 'Restart it, then say "done"';
  assert.deepEqual(left(reply(`1. ${bare}`), 'you: later', '**Is the page up?**', 'you: done'), [bare]);
  assert.deepEqual(left(reply(`1. ${bare}`), 'you: done'), []);
  const [one, two] = ['Open the shop and say "signed in"', 'Open the bank and say "signed in"'];
  assert.deepEqual(left(reply(`1. ${one}`), 'you: hm', reply(`1. ${two}`), 'you: signed in'), [one]);
  assert.equal(left(reply(`1. ${one}\n2. ${two}`), 'you: signed in').length, 2);
});

test('a question without letters goes once answered, and stays when put off', () => {
  const merge = reply('1. Can I merge it?');
  for (const x of ['1: yes', 'yes', 'yes please, go ahead', 'yes. also fix the header', 'no', 'no thanks', '1: not without tests']) assert.deepEqual(left(merge, `you: ${x}`, '**Right.**'), [], x);
  for (const x of ['1: later', '1: is it safe', '1: are you sure', '1: does it pass', 'no idea', '1: which branch?', 'what is in it?', 'the header is off', 'yes? what for', 'no errors in the log now', 'no rush, look at the header first', 'no wait', 'yes, later', 'ok, which branch?', 'no, what does it do?', 'sure, let me look first', 'ok, which branch', '1: maybe', '1: hold on', "1: haven't decided"]) assert.deepEqual(left(merge, `you: ${x}`), ['Can I merge it?'], x);
  // Yes to something asked since isn't yes to this.
  assert.deepEqual(left(merge, 'you: fix the header', '**Fixed. Shall I look at the footer?**', 'you: yes'), ['Can I merge it?']);
  assert.deepEqual(left(reply('1. **Name:** what should it be called?\n2. Ship it?  A today · B Monday'), 'you: 1: Nova\n2: A'), []);
  assert.deepEqual(left(reply('1. **Name:** what should it be called?'), 'you: yes'), ['**Name:** what should it be called?']);
});

test('a step with a question in its aside is still a step', () => {
  const step = 'Sign in on pc (need the link?)';
  for (const x of ['1: not done yet', '1: no link here', 'yes']) assert.deepEqual(left(reply(`1. ${step}`), `you: ${x}`), [step], x);
  assert.deepEqual(left(reply(`1. ${step}`), 'you: 1: done'), []);
});

test('a step worded as a question is a step: only saying it is done closes it', () => {
  const step = '**Payments:** can you sign in?';
  const asked = reply(`1. ${step}`);
  for (const x of ["1: I haven't signed in", '1: it says access denied', "1: I'll do it tonight", '1: signed in, but it says error', '1: yes', 'yes, will do tonight', 'no, not yet', 'yes']) assert.deepEqual(left(asked, `you: ${x}`), [step], x);
  for (const x of ['1: signed in', '1: done, thanks', 'done', 'signed in to Payments']) assert.deepEqual(left(asked, `you: ${x}`), [], x);
  assert.deepEqual(left(reply(`1. Ship it?  A today · B Monday\n2. ${step}`), "you: 1 A\n2: I haven't signed in"), [step]);
});

test('an answer by number reaches the reply that asked, whatever was asked before', () => {
  const before = [reply('1. Ship it?  A today · B Monday'), 'you: 1 A'];
  const steps = reply('1. **Payments:** sign in\n2. **Logo:** pick');
  const logo = '**Logo:** pick';
  for (const x of ['1: done', '1: signed in', '1 done', '1 is done', '1. done', '1: signed in, thanks']) {
    assert.deepEqual(left(...before, steps, `you: ${x}`), [logo], x);
    assert.deepEqual(left(...before, reply('1. **Payments:** sign in'), `you: ${x}`), [], x);
  }
  assert.deepEqual(left(...before, steps, 'you: 1: signed in\nbut it says error').length, 2);
  assert.deepEqual(left(...before, steps, 'you: 1 done, 2: done'), []);
  assert.deepEqual(left(...before, reply(`1. **Name:** what should it be called?\n2. ${logo}`), 'you: 1: Nova'), [logo]);
  assert.deepEqual(left(...before, reply(`1. Can I merge it?\n2. ${logo}`), 'you: 1: yes'), [logo]);
  assert.deepEqual(left(...before, reply(`1. Can I merge it?\n2. ${logo}`), 'you: 1 yes'), [logo]);
  assert.deepEqual(left(reply('1. Sign in'), 'you: done', steps, 'you: 1: signed in'), [logo]);
  // A list of your own is not an answer to theirs.
  assert.equal(left(...before, reply(`1. **Name:** what should it be called?\n2. ${logo}`), 'you: 1. fix the header\n2. add a footer').length, 2);
});

test('it does in a later message, on one line, and to steps under a heading', () => {
  const asked = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  assert.deepEqual(left(asked, 'you: 1 A', 'you: 2: signed in'), []);
  assert.deepEqual(left(asked, 'you: 1 A', '**Shipped.**', 'you: 2: signed in'), []);
  for (const x of ['1 A, 2: done', '1 A, 2 done', '1 A and 2 done']) assert.deepEqual(left(asked, `you: ${x}`), [], x);
  // The number may be from a list given since.
  assert.deepEqual(left(asked, 'you: 1 A', '**Two ways:**\n1. Fast\n2. Slow', 'you: 2: done'), ['**Payments:** sign in']);
  const forms = (n) => reply(`${n}. Ship it?  A today · B Monday\n\n**Forms**\n1. **Photos:** tick the box\n2. **Domain:** approve it`);
  assert.deepEqual(left(forms(65), 'you: 65 A\n1: done'), ['**Domain:** approve it']);
  // One number for two things: only a letter can be told apart.
  assert.equal(left(forms(1), 'you: 1: done').length, 3);
  assert.deepEqual(left(forms(1), 'you: 1 A'), ['**Photos:** tick the box', '**Domain:** approve it']);
  assert.deepEqual(left(asked, 'you: hm', '**Tests pass.**', 'you: About your reply that starts "Moved along.": 2: done'), ['Ship it?']);
});

test('an answer taken back opens it again', () => {
  const ship = reply('1. Ship it?  A today · B Monday');
  const both = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  for (const x of ['I changed my mind', 'wait, scratch that', 'actually never mind']) {
    assert.deepEqual(left(ship, 'you: 1 A', `you: ${x}`), ['Ship it?'], x);
    assert.deepEqual(left(ship, 'you: 1 A', '**On it.**', `you: ${x}`), ['Ship it?'], x);
    // One question of a reply's, with letters, is read as Decisions reads it: only a reply's sole one reopens.
    assert.deepEqual(left(both, 'you: 1 A, 2 done', `you: ${x}`), ['**Payments:** sign in'], x);
    assert.deepEqual(left(ship, 'you: 1 A', `you: ${x}`, 'you: 1 B'), [], x);
    const [asked] = needsList(talk(ship));
    for (const again of [withBack('', asked, '1 A'), answerText({ 1: 'A' }, 'also fix the header'), '1 A please']) assert.deepEqual(left(ship, 'you: 1 A', `you: ${x}`, `you: ${again}`), [], again);
    // About what was asked since, not this.
    assert.deepEqual(left(ship, 'you: 1 A', '**On it.** Want a changelog too?', `you: ${x}`), [], x);
  }
});

test('questions with letters are open here exactly when Decisions has them open', () => {
  const two = reply('1. Ship it?  A today · B Monday\n2. Name?  A Nova · B Atlas');
  const [x] = needsList(talk(two));
  for (const said of [['1 A'], ['1 A, 2 B'], [answerText({ 1: 'A' }, 'also fix the header')], ['1 A', 'scratch that'], ['hm', withBack('', x, '1 A'), 'scratch that'], ['1 A please', 'I changed my mind'], ['2 D']]) {
    const all = talk(two, ...said.map((m) => `you: ${m}`));
    assert.deepEqual(needsList(all).map((n) => n.ask.n), openDecisions(all, -1).flatMap((d) => d.asks.map((a) => a.n)), said.join(' / '));
  }
});

test('never minding something else takes nothing back', () => {
  assert.deepEqual(left(reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in'), 'you: 1 A, 2 done', 'you: never mind the header, fix the footer'), []);
});

test('pointing at a reply answers that one, though another starts the same', () => {
  const at = (said) => `you: ${pointerText('Moved along.', null, said)}`;
  assert.deepEqual(left(reply('1. **Payments:** sign in'), 'you: hm', reply('1. **Logo:** pick'), at('1: done')), ['**Payments:** sign in']);
  assert.deepEqual(left(reply('**Forms**\n1. **Photos:** tick the box\n2. **Domain:** approve it'), 'you: hm', at('1: done')), ['**Domain:** approve it']);
  assert.deepEqual(left(reply('1. **Payments:** sign in'), 'you: hm', 'you: About your reply that starts "Gone"\n\n1: done'), ['**Payments:** sign in']);
});

test('answers joined by a full stop, as the app joins a tapped one and a typed one, all count', () => {
  const both = reply('1. Ship it?  A today · B Monday\n2. **Payments:** sign in');
  for (const x of ['2: done', '2 done', '2: signed in']) assert.deepEqual(left(both, `you: ${answerText({ 1: 'A' }, x)}`), [], x);
  assert.deepEqual(left(reply('1. Ship it?  A today · B Monday\n2. Can I merge it?'), `you: ${answerText({ 1: 'A' }, '2: yes')}`), []);
  const steps = reply('1. **Payments:** sign in\n2. **Logo:** pick');
  for (const x of ['1: signed in. 2: done', '1 and 2 done', '1, 2 done', '1:done, 2:done']) assert.deepEqual(left(steps, `you: ${x}`), [], x);
  for (const x of ['1 and 2 not done', 'on version 3.2 done with it', 'see 1, 2 later']) assert.deepEqual(left(steps, `you: ${x}`).length, 2, x);
  assert.deepEqual(left(both, 'you: 1: hmm let me think'), ['Ship it?', '**Payments:** sign in']);
});

test('the words and names a step gives close it as they are written', () => {
  for (const x of ["I've signed in", 'yes, delete it', 'signed in, continue']) assert.ok(saysDone(`Do it, then say "${x}"`, x, { just: true }), x);
  assert.ok(!saysDone('Do it, then say "signed in"', 'signed in?'));
  assert.ok(saysDone('**Node.js:** update it', 'updated Node.js. what next?'));
  assert.ok(saysDone('**example.com:** renew it', 'example.com is done'));
  assert.ok(saysDone('**Sign in to the bank:** use the app', 'Sign in to the bank is done'));
});

test('asking for a step, or thanking for it, does not say it is done', () => {
  for (const [step, x] of [
    ['**Signed forms:** send them to Sam', 'send the signed forms to Sam'],
    ['**Try the updated app:** open it on the Mac', 'try the updated app'],
    ['**Payments:** sign in', 'thanks for the updated Payments'],
    ['**Payments:** sign in', 'thanks for updated Payments'],
    ['**Logo:** send the updated file', 'send updated Logo file'],
  ]) assert.ok(!saysDone(step, x), x);
  assert.ok(saysDone('**Signed forms:** send them to Sam', 'sent the signed forms'));
  assert.ok(saysDone('**Signed forms:** send them to Sam', 'signed forms sent'));
});

test('a question you put off is still on the list', () => {
  const asked = reply('1. Ship it?  A today · B Monday\n2. Name?  A Nova · B Atlas');
  for (const x of ['later', 'not sure yet', "I don't know", 'skip for now', 'what does B do?', 'let me think', 'need to ask Sam first', "I'll check"]) assert.deepEqual(left(asked, `you: 1: ${x}\n2: B`), ['Ship it?'], x);
  assert.deepEqual(left(asked, 'you: 1: check both first\n2: B'), []);
  assert.deepEqual(left(asked, 'you: 1: later this week, on Friday\n2: B'), []);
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

// The page's thread as it goes on: window.go shows the first k entries, with the latest reply given.
const GOING = `
import { createRoot } from "react-dom/client";
import { createElement as h } from "react";
import { flushSync } from "react-dom";
import { NeedsList } from "${src}components/reader/NeedsList.tsx";
const none = () => {};
const root = createRoot(document.getElementById("root"));
window.go = (entries, latest) => flushSync(() => root.render(h("div", null, "Page", h(NeedsList, { entries, thread: "a:s", latest, picks: {}, onPick: none, draft: "", onDraft: none, onShow: none }))));
window.away = () => JSON.parse(localStorage.getItem("observatory.decisions.putAway") ?? "{}")["a:s"] ?? [];
window.go([], -1);
`;

test('after a tick it stays for Undo, then hides again as the thread goes on', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, GOING);
  await ready(page.getByText('Page'));
  const said = talk(reply('1. Sign in on pc'), 'you: hm', '**Tests pass.**', 'you: and?', reply('1. Ship it?  A today · B Monday'));
  const go = (k, latest) => page.evaluate(([e, l]) => window.go(e, l), [said.slice(0, k), latest]);
  await go(3, 2);
  await page.locator('.rd-open > summary').click();
  await page.getByRole('button', { name: 'Mark it done' }).click();
  await ready(page.getByText('nothing left'));
  await go(4, -1);
  assert.equal(await page.locator('.rd-open').count(), 0);
  // The new question is on its own card, right above.
  await go(5, 4);
  assert.equal(await page.locator('.rd-open').count(), 0);
});

test('a question ticked while its reply is the latest is put away once you speak, and Undo takes it out', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, GOING);
  await ready(page.getByText('Page'));
  const said = talk(reply('1. Sign in on pc'), 'you: hm', reply('1. Ship it?  A today · B Monday'), 'you: next', '**Tests pass.**');
  const go = (k, latest) => page.evaluate(([e, l]) => window.go(e, l), [said.slice(0, k), latest]);
  await go(3, 2);
  await page.locator('.rd-open > summary').click();
  await page.getByRole('button', { name: 'Take it off the list' }).click();
  await ready(page.getByText('Needs you · 1'));
  assert.deepEqual(await page.evaluate(() => window.away()), []);
  await go(5, 4);
  await until(() => page.evaluate(() => window.away()), [2]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await ready(page.getByText('Needs you · 2'));
  assert.deepEqual(await page.evaluate(() => window.away()), []);
});
