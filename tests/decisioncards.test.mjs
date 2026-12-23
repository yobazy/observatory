import test from 'node:test';
import assert from 'node:assert/strict';
import { DECLINE, answerText, answersSaid, askedBefore, readCard, suggested } from '../src/nebula/replycard.ts';
import { openDecisions, pendingCard } from '../src/nebula/openDecisions.ts';
import { askHash, revisions, seenOf, stalePicks, withRevisions } from '../src/nebula/askVersions.ts';
import { NO_ANSWER, dropStale, outgoing, staleIn, withPicks } from '../src/nebula/inboxAnswers.ts';

const card = (needs) => readCard(`**Done.**\n\n**Needs you**\n${needs}\n\n🟠 Keep open: waiting on you`);

test('the option a reply marks as its pick is the default, however it says so', () => {
  // As real replies write it (tests/fixtures, moments).
  assert.deepEqual(suggested(card('1. Budget? A: only spend since your last prompt *(my pick)* · B: merge as is')), { 1: 'A' });
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (Recommended)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Ship?  A today, my pick · B Monday')), { 1: 'A' });
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday — recommended')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Name? A Nova · B Atlas (recommended, it\'s shorter)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Ship? (my pick: B)  A today · B Monday')), { 1: 'B' });
  // "(Recommended — why)" and "(recommended for now)": a reason after any word or dash.
  assert.deepEqual(suggested(card('1. Rows with no currency?  A fill it in and flag the row (Recommended — it never blocks an import) · B reject the file')), { 1: 'A' });
  assert.deepEqual(suggested(card('1. Old importer?  A remove it · B keep it a release (recommended for now)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (not recommended)')), {});
  // "My picks: 1B" said under the list.
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday\n\nMy picks: 1B')), { 1: 'B' });
});

test('a mark with a condition after it is not a pick: only a stop, a dash or "for now" may follow the word', () => {
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended only if the data is small)')), {});
  assert.deepEqual(suggested(card('1. Sheet?  A a full-screen modal (recommended by Apple\'s HIG, but slower) · B an inline panel')), {});
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (my pick would have been A)')), {});
  // A condition after the stop is still a condition (Decisions round 3).
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended, but only if the data is small)')), {});
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended — if the data stays small)')), {});
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended, only if the data is small)')), {});
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended; only when reads dominate)')), {});
  // …while a reason with "but" further on is still a pick (final review: so is "but", "unless", "when" or
  // "only" right after the stop, unless it's "but only", "only if", "only when" or "if").
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended, it\'s faster but larger)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (recommended - it waits for QA)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (recommended: QA)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended — but slower)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended, unless you need range scans)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended; when in doubt)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (recommended - only one that works)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (my pick; unless writes dominate)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree · B a hash (Recommended: when reads dominate)')), { 1: 'B' });
  assert.deepEqual(suggested(card('1. Index?  A a B-tree (recommended, only for now) · B a hash')), { 1: 'A' });
});

test('no mark, no default', () => {
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday')), {});
  assert.deepEqual(suggested(card('1. Ship?  A today · B Monday (not recommended)')), {});
  // "(default)" names a setting's current value, not the reply's pick.
  assert.deepEqual(suggested(card('1. Retention?  A 30 days (default) · B 7 days')), {});
  // A letter in the question's prose isn't a pick.
  assert.deepEqual(suggested(card('1. Keep the recommended B-tree index?  A yes · B no')), {});
});

test('Decline answers "N: decline", like any written-in answer, and counts as answered', () => {
  assert.equal(answerText({ 2: DECLINE }, ''), '2: decline');
  assert.equal(answerText({ 1: 'A', 2: DECLINE }, ''), '1 A\n2: decline');
  assert.deepEqual(answersSaid('1 A\n2: decline'), { 1: 'A', 2: 'decline' });
  const entries = [
    { n: 1, kind: 'you', text: 'Ship the thing' },
    { n: 2, kind: 'claude', text: `**Done.**\n\n**Needs you**\n1. Ship?  A today · B Monday\n2. Tag it?  A yes · B no\n\n🟠 Keep open: waiting` },
    { n: 3, kind: 'you', text: '1 A\n2: decline' },
    { n: 4, kind: 'claude', text: '**Shipped.**\n\n**Needs you**\n1. Announce?  A yes · B no\n\n🟠 Keep open: waiting' },
  ];
  assert.deepEqual(openDecisions(entries, 4), []);
  // Only answers, so it isn't what the next turn was about.
  assert.equal(askedBefore(entries, 4), 'Ship the thing');
});

const ask1 = `**Before**\n\n**Needs you**\n1. **How should S9 count spend?** A: since your last prompt *(my pick)* · B: merge as is\n2. Name? A Nova · B Atlas\n\n🟠 Keep open: 1 waits`;
const ask2 = `**Rebased**\n\n**Needs you**\n1. Tag it? A yes · B no\n\n🟠 Keep open: 1 waits`;
const ask3 = `**Now**\n\n**Needs you**\n1. **How should S9 count spend?** A: since your last prompt · B: merge as is · C: drop the check *(my pick)*\n\n🟠 Keep open: 1 waits`;

test('a decision asked again is superseded on the older reply and revised on the newest', () => {
  const entries = [
    { n: 1, kind: 'claude', text: ask1 },
    { n: 2, kind: 'you', text: 'go on' },
    { n: 3, kind: 'claude', text: ask2 },
    { n: 4, kind: 'claude', text: ask3 },
  ];
  const marks = revisions(entries);
  assert.deepEqual(marks.get(1), { 1: 'superseded' });
  assert.equal(marks.get(3), undefined);
  assert.deepEqual(marks.get(4), { 1: 'revised' });
  const newest = withRevisions(readCard(ask3), marks.get(4));
  assert.equal(newest.asks[0].revised, true);
  assert.equal(newest.asks[0].superseded, undefined);
  const older = withRevisions(readCard(ask1), marks.get(1));
  assert.equal(older.asks[0].superseded, true);
  assert.equal(older.asks[1].superseded, undefined);
  // The latest reply in Decisions carries the marker too.
  assert.equal(pendingCard(entries).card.asks[0].revised, true);
  // Asked once: nothing marked.
  assert.equal(revisions([{ n: 1, kind: 'claude', text: ask1 }]).size, 0);
});

test('a superseded decision leaves the open-decisions tray to its newest version', () => {
  const entries = [
    { n: 1, kind: 'claude', text: ask1 },
    { n: 2, kind: 'you', text: 'something else first' },
    { n: 3, kind: 'claude', text: ask2 },
    { n: 4, kind: 'you', text: '1 A' },
    { n: 5, kind: 'claude', text: ask3 },
  ];
  // Reply 1's decision 1 is asked again on the latest, so only its "Name?" stays open.
  const open = openDecisions(entries, 5);
  assert.deepEqual(open.map((o) => [o.entry, o.asks.map((a) => a.n)]), [[1, [2]]]);
});

test('a decision\'s version changes with its question or options, not its Markdown', () => {
  const a = card('1. **Ship?**  A today · B Monday').asks[0];
  assert.equal(askHash(a), askHash(card('1. Ship?  A: today · B: Monday').asks[0]));
  assert.notEqual(askHash(a), askHash(card('1. Ship?  A today · B Tuesday').asks[0]));
  assert.notEqual(askHash(a), askHash(card('1. Ship it all?  A today · B Monday').asks[0]));
  assert.match(askHash(a), /^[0-9a-f]{8}$/);
});

test('an answer picked on a version that is no longer up is stale', () => {
  const v1 = card('1. Ship?  A today · B Monday\n2. Tag?  A yes · B no');
  const v2 = card('1. Ship?  A today · B Tuesday\n2. Tag?  A yes · B no');
  const seen = { 1: seenOf(v1, 7, 1), 2: seenOf(v1, 7, 2) };
  const picks = { 1: 'B', 2: 'A' };
  assert.deepEqual(stalePicks(picks, seen, 7, v1), []);
  // Revised in place on the same reply: only the changed one.
  assert.deepEqual(stalePicks(picks, seen, 7, v2), [1]);
  // A newer reply, or the reply replaced: every pick goes back to you.
  assert.deepEqual(stalePicks(picks, seen, 9, v1), [1, 2]);
  // The decision is gone.
  assert.deepEqual(stalePicks(picks, seen, 7, card('1. Ship?  A today · B Monday')), [2]);
  assert.deepEqual(stalePicks(picks, seen, 7, null), [1, 2]);
  // Undone taps and typed answers (no record) aren't checked.
  assert.deepEqual(stalePicks({ 1: '', 2: 'A' }, { 2: seen[2] }, 7, v1), []);
  assert.deepEqual(stalePicks({ 3: 'A' }, {}, 7, v1), []);
});

test('Decisions keeps the version each pick was made on, and drops a stale one', () => {
  const v1 = card('1. Ship?  A today · B Monday\n2. Tag?  A yes · B no');
  const v2 = card('1. Ship?  A today · B Tuesday\n2. Tag?  A yes · B no');
  let a = withPicks(NO_ANSWER, v1, 4, { 1: 'B', 2: DECLINE });
  assert.equal(a.seen[1].entry, 4);
  assert.equal(outgoing([], a), '1 B\n2: decline');
  assert.deepEqual(staleIn(v1, 4, a), []);
  assert.deepEqual(staleIn(v2, 4, a), [1]);
  a = dropStale(a, staleIn(v2, 4, a));
  assert.deepEqual(a.picks, { 2: DECLINE });
  assert.deepEqual(a.changed, [1]);
  assert.equal(a.seen[1], undefined);
  // Picking on it again clears the mark, on the version up now.
  a = withPicks(a, v2, 4, { ...a.picks, 1: 'A' });
  assert.deepEqual(a.changed, []);
  assert.equal(a.seen[1].hash, askHash(v2.asks[0]));
  // An undone tap forgets its version.
  a = withPicks(a, v2, 4, { ...a.picks, 1: '' });
  assert.equal(a.seen[1], undefined);
});
