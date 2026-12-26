import test from 'node:test';
import assert from 'node:assert/strict';
import { answeredList, answeringOf, readerAnswer, readResolved, resolvedOf, resolvedSince, withResolved } from '../src/nebula/resolvedDecisions.ts';
import { NO_ANSWER } from '../src/nebula/inboxAnswers.ts';
import { readCard } from '../src/nebula/replycard.ts';
import { openDecisions } from '../src/nebula/openDecisions.ts';

const H = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 15, 12);
const R = (id, hoursAgo, said = 'A · Ship today') => ({ id, name: `t-${id}`, question: 'Ship it?', said, at: NOW - hoursAgo * H });

test('Resolved holds decisions answered in the last 24 h, newest first', () => {
  const list = [R('a', 30), R('b', 2), R('c', 23.5), R('d', 0.1)];
  assert.deepEqual(resolvedSince(list, NOW).map((r) => r.id), ['d', 'b', 'c']);
});

test('an answer recorded goes first and drops what is over a day old', () => {
  const list = withResolved([R('b', 2), R('a', 25)], R('c', 0), NOW);
  assert.deepEqual(list.map((r) => r.id), ['c', 'b']);
});

test('the same answer recorded twice in a moment is kept once; a second decision on the thread is kept', () => {
  let list = withResolved([], R('a', 0), NOW);
  list = withResolved(list, { ...R('a', 0), at: NOW + 1000 }, NOW + 1000);
  assert.equal(list.length, 1);
  list = withResolved(list, { ...R('a', 0, 'B · Monday'), at: NOW + 2000 }, NOW + 2000);
  assert.deepEqual(list.map((r) => r.said), ['B · Monday', 'A · Ship today']);
});

test('saved answers read back, and a broken entry is left out', () => {
  const saved = JSON.stringify([R('a', 1), { id: 'b', at: 'soon' }, null]);
  assert.deepEqual(readResolved(saved), [R('a', 1)]);
  assert.deepEqual(readResolved('{'), []);
  assert.deepEqual(readResolved(null), []);
});

// S141: answers sent from a thread's Read view count under Resolved too.
const REPLY = `**Retries back off now.**

**Needs you**
1. **Commit and push this?** A commit & push · B leave it for now
2. Also cap retries at 30s? A yes · B no

🟠 Keep open: waiting on you.`;
const EARLIER = `**Picked a colour.**

**Needs you**
1. Which accent? A blue · B green

🟠 Keep open: waiting on you.`;
const entries = [
  { n: 1, kind: 'you', text: 'Make the accent nicer' },
  { n: 2, kind: 'claude', text: EARLIER },
  { n: 3, kind: 'you', text: 'Now the retries' },
  { n: 4, kind: 'claude', text: REPLY },
];
const card = readCard(REPLY);
const earlier = openDecisions(entries, 4);
const agent = { id: 'ag1', name: 'retry-fix' };
const inRead = { id: agent.id, name: agent.name, card, earlier, prompt: null };
// Through localStorage and back, as the panel reads it.
const saved = (list) => readResolved(JSON.stringify(list));

test('an answer sent from a Read view card is in readResolved()', () => {
  const answer = readerAnswer(card, { 1: 'A', 2: 'B' }, '', earlier);
  const list = saved(answeredList([], inRead, answer, NOW));
  assert.deepEqual(list, [{ id: 'ag1', name: 'retry-fix', question: 'Commit and push this?', said: 'commit & push · no', at: NOW }]);
});

test('answers typed in the Read view box ("1 b") read as the options, like taps', () => {
  const answer = readerAnswer(card, {}, '1 b, 2 a and add a test', earlier);
  assert.deepEqual(resolvedOf(inRead, answer, NOW).said, 'leave it for now · yes · “and add a test”');
});

test('an earlier decision answered from the tray over the box says what it asked', () => {
  const tray = `About your reply that starts "${earlier[0].quote}": 1 B`;
  const answer = readerAnswer(card, {}, tray, earlier);
  assert.deepEqual(answer.back, { 2: { 1: 'B' } });
  const r = resolvedOf(inRead, answer, NOW);
  assert.deepEqual([r.question, r.said], ['Which accent?', 'green']);
  assert.equal(resolvedOf(inRead, readerAnswer(card, {}, `About your reply that starts "${earlier[0].quote}": 1: decline`, earlier), NOW).said, 'None of these');
});

test('a Read view message that picks nothing is not a decision answered', () => {
  assert.equal(readerAnswer(card, {}, 'what does 30s mean here?', earlier), null);
  assert.equal(readerAnswer(card, { 1: '' }, '', earlier), null);
  assert.equal(readerAnswer(readCard('Plain prose, no card.'), {}, '1 a', []), null);
});

test('the same answer recorded from Decisions and the Read view within a few seconds is one row', () => {
  const w = { agent, card, earlier, prompt: false, said: '', asked: 'Now the retries', n: 4 };
  const fromPanel = { ...NO_ANSWER, picks: { 1: 'A', 2: 'B' } };
  let list = answeredList([], answeringOf(w), fromPanel, NOW);
  list = answeredList(list, inRead, readerAnswer(card, { 1: 'A', 2: 'B' }, '', earlier), NOW + 2000);
  assert.equal(list.length, 1);
  // A different answer to it later is its own row.
  list = answeredList(list, inRead, readerAnswer(card, { 1: 'B' }, '', earlier), NOW + 9000);
  assert.deepEqual(list.map((r) => r.said), ['leave it for now', 'commit & push · no']);
});

test('a terminal prompt answered from Decisions still reads as what it was about', () => {
  const w = { agent, card: null, earlier: [], prompt: true, said: '**Allow npm install?**', asked: 'Set it up', n: -1 };
  assert.deepEqual(resolvedOf(answeringOf(w), null, NOW), { id: 'ag1', name: 'retry-fix', question: 'Allow npm install?', said: '', at: NOW });
});
