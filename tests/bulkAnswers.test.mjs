import test from 'node:test';
import assert from 'node:assert/strict';
import { readCard } from '../src/nebula/replycard.ts';
import { NO_ANSWER, withPicks } from '../src/nebula/inboxAnswers.ts';
import { saidLines, takeBack } from '../src/nebula/bulkAnswers.ts';

const card = readCard(`**Retries back off now.**

**Needs you**
1. **Commit and push this?** A commit & push (recommended) · B leave it for now
2. Also cap retries at 30s? A yes · B no

I'd pick 1A, 2A.`);

test('each answer about to go is listed with its question, in words', () => {
  assert.deepEqual(saidLines(card, [], { ...NO_ANSWER, picks: { 2: 'B', 1: 'A' }, draft: ' ship it ' }), [
    { asked: 'Commit and push this?', said: 'commit & push' },
    { asked: 'Also cap retries at 30s?', said: 'no' },
    { asked: '', said: '“ship it”' },
  ]);
  // A tap undone says nothing, one written in reads as written, and an earlier reply's comes last.
  const earlier = [{ entry: 3, quote: 'Pick a colour', asks: card.asks }];
  assert.deepEqual(saidLines(card, earlier, { ...NO_ANSWER, picks: { 1: '', 2: 'cap at 60s' }, back: { 3: { 1: 'B' } } }), [
    { asked: 'Also cap retries at 30s?', said: 'cap at 60s' },
    { asked: 'Commit and push this?', said: 'leave it for now' },
  ]);
  // Typed answers read as picks; one picked and typed shows both as they are.
  assert.deepEqual(saidLines(card, [], { ...NO_ANSWER, draft: '1 B, 2 A' }), [
    { asked: 'Commit and push this?', said: 'leave it for now' },
    { asked: 'Also cap retries at 30s?', said: 'yes' },
  ]);
  assert.deepEqual(saidLines(card, [], { ...NO_ANSWER, picks: { 1: 'A' }, draft: '1 B' }), [
    { asked: 'Commit and push this?', said: 'commit & push' },
    { asked: '', said: '“1 B”' },
  ]);
  assert.deepEqual(saidLines(null, [], NO_ANSWER), []);
});

test('undoing Pick recommended leaves what you changed or sent since', () => {
  const rec = () => withPicks(NO_ANSWER, card, 1, { 1: 'A' });
  const made = { a: rec(), b: rec(), c: rec(), d: rec() };
  const before = { d: { ...NO_ANSWER, changed: [1] } };
  const changed = withPicks(made.b, card, 1, { 1: 'B' });
  // b was changed and c sent since; e was never picked for.
  const now = { a: made.a, b: changed, d: made.d, e: rec() };
  assert.deepEqual(takeBack(now, made, before), { b: changed, d: before.d, e: now.e });
});
