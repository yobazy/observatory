// The desk's log by piece of work (leadLogGroups.ts), from the rows the
// real log makes (leadLog.ts).
import test from 'node:test';
import assert from 'node:assert/strict';

const { leadLog } = await import('../src/nebula/leadLog.ts');
const { logGroups, sentLines, tally, workIndex } = await import('../src/nebula/leadLogGroups.ts');
const { EMPTY_DESK } = await import('../src/nebula/leadDesk.ts');
const { withHeld } = await import('../src/nebula/leadWake.ts');

const P = '[observatory] ';
const MIN = 60_000;
/** What the app did, a minute apart, oldest first. */
const did = (...lines) => lines.map((line, i) => ({ at: (i + 1) * MIN, line: `${P}${line}` }));
const name = (id) => ({ a1: 'Cart Badge', r1: 'Review Cart Badge', m1: 'Tidy Notes', m2: 'Read Logs' })[id];
/** The log's items as [title or text, steps] pairs. */
function grouped(record, entries = [], o = { main: 'main', name }) {
  const rows = leadLog(entries, record, [], EMPTY_DESK, name);
  return logGroups(rows, sentLines(entries, record), o).map((it) => ('group' in it ? [it.group.title, it.group.steps] : it.row.text));
}

test('a branch that was started, nudged, merged, archived and removed is one row, with what became of it in order', () => {
  const record = did('started cart-badge (agent a1)', 'nudged a1', 'merged #7', 'PR merged #7: Cart Badge on cart-badge (agent a1) https://github.com/acme/shop/pull/7: merged', 'archived r1', 'archived a1', 'removed the worktree on cart-badge');
  // The reviewer is on the branch by its own line, which the log itself leaves out.
  const entries = [
    { n: 0, kind: 'you', text: 'You are the lead…', at: 0 },
    { n: 1, kind: 'you', text: `${P}finished: Review Cart Badge on cart-badge (agent r1): VERDICT: PASS`, at: 200 },
  ];
  assert.deepEqual(grouped(record, entries), [['Cart Badge', 'started, nudged, merged #7, archived 2, removed']]);
});

test('each branch is its own row, newest first, and what belongs to none stays a row of its own', () => {
  const record = did('started fix-a (agent a1)', 'started fix-b (agent b1)', 'the user answered "Cart retries": Stop and tell them (your question: Stop?)', 'merged #7', 'archived a1', 'bug report from Lead blog (agent x9): the desk shows a stale count');
  const entries = [
    { n: 0, kind: 'you', text: 'You are the lead…', at: 0 },
    { n: 1, kind: 'you', text: `${P}PR opened #7: Fix A on fix-a (agent a1) https://github.com/acme/shop/pull/7`, at: 30 },
  ];
  assert.deepEqual(grouped(record, entries), ['Lead blog reports: the desk shows a stale count', ['Fix A', 'started, merged #7, archived'], 'You answered Cart retries: Stop and tell them', 'Started fix-b']);
});

test("threads in the main checkout aren't one piece of work: each has its own row", () => {
  const record = did('nudged m1', 'nudged m2', 'archived m1', 'archived m2');
  const entries = [
    { n: 0, kind: 'you', text: 'You are the lead…', at: 0 },
    { n: 1, kind: 'you', text: withHeld('Tidy up', [`${P}finished: Tidy Notes on main (agent m1): done`, `${P}finished: Read Logs on main (agent m2): done`]), at: 10 },
  ];
  assert.deepEqual(grouped(record, entries), [['Read Logs', 'nudged, archived'], ['Tidy Notes', 'nudged, archived']]);
  // With no main checkout named, they'd be one.
  assert.deepEqual(grouped(record, entries, { name }), [['Tidy Notes', 'nudged 2, archived 2']]);
});

test("a branch whose checks failed is marked until it merges; a refusal isn't trouble by itself", () => {
  const rows = (record) => leadLog([], record, [], EMPTY_DESK, name);
  const of = (record) => logGroups(rows(record), sentLines([], record)).map((it) => ('group' in it ? [it.group.steps, it.group.bad] : it.row.text));
  const failed = did('started fix (agent a1)', 'CI failed #7: Fix on fix (agent a1) https://github.com/acme/shop/pull/7: lint', 'nudged a1');
  assert.deepEqual(of(failed), [['started, checks failed, nudged', true]]);
  assert.deepEqual(of([...failed, { at: 9 * MIN, line: `${P}merged #7` }]), [['started, checks failed, nudged, merged #7', false]]);
  assert.deepEqual(of(did('started fix (agent a1)', 'refused ARCHIVE a1: that thread is archived', 'stalled: Fix on fix (agent a1): cut off mid-work, nothing committed')), [["started, didn't archive, stalled", true]]);
  assert.deepEqual(of(did('started fix (agent a1)', "DONE blocked: Fix on fix (agent a1): Can't reach the API | blockers: no key")), [['started, reported blocked', true]]);
});

test('a group opens its thread and keeps its rows, newest first, as the log had them', () => {
  const record = did('started fix (agent a1)', 'nudged a1', 'removed the worktree on fix');
  const [it] = logGroups(leadLog([], record, [], EMPTY_DESK, name), sentLines([], record));
  assert.deepEqual([it.key, it.at, it.group.thread, it.group.rows.map((r) => r.text)], ['gwfix', 3 * MIN, 'a1', ['Removed fix', 'Nudged Cart Badge', 'Started fix']]);
});

test("a PR or a thread the lead's lines never placed is a row of its own, not a branch called by its number or id", () => {
  assert.deepEqual(grouped(did('merged #7', 'merged #8', 'refused MERGE #9: #9 is closed')), ["Didn't merge #9: #9 is closed", 'Merged #8', 'Merged #7']);
  assert.deepEqual(grouped(did('nudged zz', 'archived zz')), [['zz', 'nudged, archived']]);
});

test('which branch a thread and a PR are on is read off every line, the routine ones too', () => {
  const { branchOf, titleOf } = workIndex([`${P}finished: Review A, on its own on fix-a (agent r1): ok`, `${P}PR opened #7: Fix A on fix-a (agent a1) https://github.com/acme/shop/pull/7`, `${P}started fix-b (agent b1)`, `${P}archived a1`, 'not a line']);
  assert.deepEqual([...branchOf], [['r1', 'fix-a'], ['a1', 'fix-a'], ['#7', 'fix-a'], ['b1', 'fix-b']]);
  assert.deepEqual([...titleOf], [['fix-a', 'Fix A']]);
});

test('the tally says what happened since you last wrote, and nothing when nothing counted did', () => {
  const record = did('started fix (agent a1)', 'merged #7', 'the user merged #8 (your ASK)', 'archived a1', 'archived r1', 'removed the worktree on fix', 'nudged a2', 'CI failed #9: Other on other (agent a2): lint', 'refused REMOVE other: other has uncommitted changes', 'the user answered "Cart retries": Stop (your question: Stop?)');
  const rows = leadLog([], record, [], EMPTY_DESK, name);
  assert.equal(tally(rows, 0), '2 merged, 1 started, 2 archived, 1 worktree removed, 1 nudged, 1 went wrong, 1 not done');
  assert.equal(tally(rows, 4 * MIN), '2 archived, 1 worktree removed, 1 nudged, 1 went wrong, 1 not done');
  assert.equal(tally(rows, 10 * MIN), '');
});

test('twelve pieces of work, built, merged and cleaned up: 72 rows of log are 12', () => {
  const lines = [];
  for (let i = 1; i <= 12; i++) lines.push(`started work-${i} (agent t${i})`, `merged #${200 + i}`, `PR merged #${200 + i}: Work ${i} on work-${i} (agent t${i}) https://github.com/acme/shop/pull/${200 + i}: merged`, `archived r${i}`, `archived t${i}`, `removed the worktree on work-${i}`);
  const record = did(...lines);
  const rows = leadLog([], record, [], EMPTY_DESK, name);
  assert.equal(rows.length, 72);
  const items = logGroups(rows, sentLines([], record), { main: 'main' });
  assert.equal(items.length, 24);
  // The reviewers, which no line put on a branch, are still rows of their own…
  assert.equal(items.filter((it) => 'row' in it).length, 12);
  // …until a line of theirs is seen.
  const seen = Array.from({ length: 12 }, (_, i) => `${P}finished: Review Work ${i + 1} on work-${i + 1} (agent r${i + 1}): VERDICT: PASS`);
  const all = logGroups(rows, [...sentLines([], record), ...seen], { main: 'main' });
  assert.equal(all.length, 12);
  assert.deepEqual([all[0].group.title, all[0].group.steps], ['Work 12', 'started, merged #212, archived 2, removed']);
});
