import test from 'node:test';
import assert from 'node:assert/strict';
import { readCard, suggested } from '../src/nebula/replycard.ts';
import { NO_ANSWER, draftStale, firstQuestion, outgoing, outgoingLate, pickedWords, recommendedFor, replyAsks, standing, unanswered, unansweredLine, unmarked, withDraft, withPicks } from '../src/nebula/inboxAnswers.ts';

const card = readCard(`**Retries back off now.**

**Needs you**
1. **Commit and push this?** A commit & push · B leave it for now
2. Also cap retries at 30s? A yes · B no

I'd pick 1A, 2A.`);

test('Decisions sends the latest answers, then earlier ones in their own paragraph', () => {
  const earlier = [{ entry: 3, quote: 'Pick a colour', asks: [] }];
  assert.equal(outgoing([], NO_ANSWER), '');
  assert.equal(outgoing([], { ...NO_ANSWER, picks: { 1: 'A', 2: 'B' }, draft: 'thanks' }), '1 A, 2 B. thanks');
  assert.equal(
    outgoing(earlier, { picks: { 1: 'A' }, draft: '', back: { 3: { 1: 'B' } } }),
    '1 A\n\nAbout your reply that starts "Pick a colour": 1 B',
  );
});

test('a card offers its recommendation only until you start on it', () => {
  assert.deepEqual(recommendedFor(card, NO_ANSWER), { 1: 'A', 2: 'A' });
  assert.deepEqual(recommendedFor(card, { ...NO_ANSWER, picks: { 1: 'B' } }), {});
  assert.deepEqual(recommendedFor(card, { ...NO_ANSWER, draft: 'hold on' }), {});
  // A tap taken back doesn't count as started.
  assert.deepEqual(recommendedFor(card, { ...NO_ANSWER, picks: { 1: '' } }), { 1: 'A', 2: 'A' });
});

test('the queue shows an answer in the options\' own words', () => {
  assert.equal(pickedWords(card, { ...NO_ANSWER, picks: { 2: 'A', 1: 'B' } }), 'leave it for now · yes');
  assert.equal(pickedWords(card, { ...NO_ANSWER, picks: { 1: 'keep it a week' }, draft: 'and ping me' }), 'keep it a week · “and ping me”');
  assert.equal(pickedWords(card, { ...NO_ANSWER, picks: { 1: '' } }), '');
});

test('the queue line is the first question, in plain words', () => {
  assert.deepEqual(firstQuestion(card), { text: 'Commit and push this?', more: 1 });
  assert.equal(firstQuestion(null), null);
});

test('a half-given answer names the decisions it leaves out', () => {
  const left = (a, earlier = []) => unanswered(card, earlier, { ...NO_ANSWER, ...a });
  assert.deepEqual(left({ picks: { 1: 'B' } }), [2]);
  assert.deepEqual(left({ draft: '2 a' }), [1]);
  assert.deepEqual(left({ picks: { 1: 'B', 2: '' }, draft: 'thanks' }), [2]);
  assert.deepEqual(left({ picks: { 1: 'B', 2: 'decline' } }), []);
  // Nothing said yet, or said in words, leaves none out.
  assert.deepEqual(left({}), []);
  assert.deepEqual(left({ draft: 'hold both for now' }), []);
  // An answer to an earlier reply alone leaves out all of the latest.
  const earlier = [{ entry: 3, quote: 'Pick a colour', asks: [] }];
  assert.deepEqual(left({ back: { 3: { 1: 'B' } } }, earlier), [1, 2]);
  assert.equal(unansweredLine([2]), 'Decision 2 is unanswered');
  assert.equal(unansweredLine([1, 2, 4]), 'Decisions 1, 2 and 4 are unanswered');
});

test('an answer whose thread went on says which question it answers', () => {
  const picked = withPicks({ ...NO_ANSWER, draft: 'and also log it' }, card, 2, { 1: 'A' });
  // Still asked, as it was: it goes as it is. Unread: what's on screen stands.
  assert.deepEqual(standing(card, 2, picked, { n: 2, card }), []);
  assert.deepEqual(standing(card, 2, picked, undefined), []);
  // A newer reply asks: pick again there.
  assert.deepEqual(standing(card, 2, picked, { n: 5, card }), [1]);
  // It asks nothing now: not a change to pick again on, and no bare "1 A".
  assert.equal(standing(card, 2, picked, null), 'moved');
  assert.equal(standing(card, 2, { ...NO_ANSWER, draft: '1a' }, null), 'moved');
  assert.deepEqual(standing(card, 2, { ...NO_ANSWER, draft: 'hold on' }, null), []);

  const late = (a) => outgoingLate(card, [], { ...NO_ANSWER, ...a });
  assert.equal(late(picked), 'You asked earlier: "Commit and push this?" My answer: A, commit & push\n\nand also log it');
  assert.equal(late({ draft: '2 b, too soon' }), 'You asked earlier: "Also cap retries at 30s?" My answer: B, no\n\ntoo soon');
  assert.equal(late({ draft: 'hold both' }), 'You asked earlier: "Commit and push this?" My answer: hold both');
});

test("words written for one question don't answer the next one", () => {
  const next = readCard('**Deleted the staging table.**\n\n**Needs you**\n1. Drop it in production too? A drop it (recommended) · B keep it');
  const typed = withDraft(withDraft(NO_ANSWER, card, 2, 'no'), card, 2, 'no, leave it');
  assert.equal(draftStale(card, 2, typed), false);
  assert.deepEqual(standing(card, 2, typed, { n: 2, card }), []);
  assert.equal(draftStale(next, 7, typed), true);
  assert.equal(standing(card, 2, typed, { n: 7, card: next }), 'words');
  // Typing on as it changed doesn't make them for the new one; saying so does.
  const more = withDraft(typed, next, 7, 'no, leave it alone');
  assert.equal(draftStale(next, 7, more), true);
  assert.equal(more.wrote.question, 'Commit and push this?');
  assert.equal(draftStale(next, 7, withDraft(more, next, 7, more.draft, true)), false);
  // Cleared, the box starts over.
  assert.equal(draftStale(next, 7, withDraft(withDraft(more, next, 7, ''), next, 7, 'keep it')), false);
});

test('a card says "recommended" once, and still recommends it', () => {
  const marked = readCard('**Needs you**\n1. Drop it?\n   A. Drop it (recommended)\n   B. **Keep it**\n2. When? A today · B Monday, my pick');
  const plain = unmarked(marked);
  assert.deepEqual(plain.asks.map((q) => q.options.map((o) => o.label)), [['Drop it', '**Keep it**'], ['today', 'Monday']]);
  assert.deepEqual(suggested(plain), suggested(marked));
  assert.deepEqual(suggested(plain), { 1: 'A', 2: 'B' });
});

test('what a reply asks reads in a line, whichever way it asks', () => {
  assert.equal(replyAsks({ card, earlier: [] }), 'Commit and push this?');
  assert.equal(replyAsks({ card: readCard('**Done.**\n\n**Needs you**\nTry `npm start` and say if it **works**.'), earlier: [] }), 'Try npm start and say if it works.');
  assert.equal(replyAsks({ card: null, earlier: [{}] }), 'Decisions left open earlier');
  assert.equal(replyAsks({ card: null, earlier: [] }), 'Waits on your reply');
});
