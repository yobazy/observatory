import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptThreads,
  inMotion,
  liveThreadRice,
  motionByProject,
  motionOf,
  threadKey,
  wipNote,
  withThreadField,
} from '../src/nebula/riceMotion.ts';
import { breakdown, rank } from '../src/nebula/rice.ts';
import { buildScorePrompt, mergeSuggested, mergeThreadSuggested, parseScoreReply, toSuggestMoving } from '../src/nebula/riceSuggest.ts';
import { pruned } from '../src/nebula/prune.ts';

const today = '2026-12-14';
const reach = { '/r/shop': 5, '/r/blog': 2 };
const idea = (id, o = {}) => ({ id, text: `idea ${id}`, project: '/r/shop', createdAt: 1, ...o });
const thread = (id, o = {}) => ({ id, name: `thread ${id}`, project: '/r/shop', status: 'running', unseen: false, archived: false, since: 100, ...o });
const scored = (impact, confidence, effort, o = {}) => ({ impact, confidence, effort, ...o });
const keys = (r) => r.items.map((m) => m.key);

test('a started idea stays in motion while its thread is live, and lands (not done) once archived or its PR merged', () => {
  const ideas = [
    idea('w', { startedAs: 'A' }), // its thread asks you something
    idea('q', { startedAs: 'B' }), // finished and read, no PR: quiet but live
    idea('x', { startedAs: 'C' }), // archived
    idea('m', { startedAs: 'D' }), // PR merged
    idea('d', { startedAs: 'E', doneAt: 5 }), // done by hand
    idea('o'), // open, not started: Do next's, not In motion's
    idea('s', { startedAs: 'dispatch' }), // sent to Dispatch: no thread to follow
  ];
  const threads = [
    thread('A', { status: 'needs_feedback' }),
    thread('B', { status: 'finished' }),
    thread('C', { status: 'finished', archived: true }),
    thread('D', { status: 'finished', pr: { number: 9, state: 'merged', checks: 'passing' } }),
    thread('E', { status: 'finished' }),
  ];
  const r = inMotion({ ideas, threads, projectReach: reach, today });
  assert.deepEqual(
    r.items.map((m) => [m.key, m.motion, m.idea?.id ?? null]),
    [
      ['w', 'waiting', 'w'],
      ['q', 'idle', 'q'],
    ],
  );
  assert.deepEqual(
    r.landed.map((l) => [l.idea.id, l.why]),
    [
      ['x', 'archived'],
      ['m', 'merged'],
    ],
  );
  // Landing never marks it done.
  assert.equal(r.landed[0].idea.doneAt, undefined);
  // A done idea's thread is no idea's now, so it counts on its own while it works.
  assert.deepEqual(
    inMotion({ ideas: [idea('d', { startedAs: 'E', doneAt: 5 })], threads: [thread('E')], today }).items.map((m) => m.key),
    [threadKey('E')],
  );
  // Do next's ranking is as it was: started ideas aren't in it.
  assert.deepEqual(
    rank([idea('o', { rice: scored(1, 1, 1) }), idea('w', { startedAs: 'A', rice: scored(3, 1, 0.25) })], reach, today).map((x) => x.idea.id),
    ['o'],
  );
});

test("a thread with no idea is in motion working, waiting, finished unread or with a PR open; not otherwise", () => {
  const m = (o) => motionOf(thread('T', o), false);
  assert.equal(m({ status: 'running' }), 'working');
  assert.equal(m({ status: 'fresh' }), 'working');
  assert.equal(m({ status: 'needs_feedback' }), 'waiting');
  assert.equal(m({ status: 'running', held: true }), 'waiting'); // at a usage limit
  assert.equal(m({ status: 'finished', unseen: true }), 'unread');
  assert.equal(m({ status: 'running', stalled: true, unseen: true }), 'unread'); // back at its prompt
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'open', checks: 'failing' } }), 'review');
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'draft', checks: 'none' } }), 'review');
  assert.equal(m({ status: 'finished' }), null);
  assert.equal(m({ status: 'terminated' }), null);
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'closed', checks: 'none' } }), null);
  assert.equal(m({ status: 'needs_feedback', pr: { number: 3, state: 'merged', checks: 'passing' } }), null);
  assert.equal(m({ status: 'running', archived: true }), null);
  // A started idea's thread stays, quiet, when it's done or stopped.
  assert.equal(motionOf(thread('T', { status: 'terminated' }), true), 'idle');
});

test('in motion: what needs you first, then by score for the effort left, unscored after', () => {
  const threads = [
    thread('work-hi', { status: 'running' }),
    thread('work-lo', { status: 'running' }),
    thread('work-none', { status: 'running' }),
    thread('unread', { status: 'finished', unseen: true }),
    thread('review', { status: 'finished', pr: { number: 4, state: 'open', checks: 'pending' }, since: 50 }),
    thread('wait-new', { status: 'needs_feedback', since: 300 }),
    thread('wait-old', { status: 'needs_feedback', since: 200 }),
    thread('quiet', { status: 'finished' }),
  ];
  const ideas = [idea('quiet-idea', { startedAs: 'quiet', rice: scored(3, 1, 0.25) })];
  const threadRice = { 'work-hi': scored(2, 1, 0.5), 'work-lo': scored(1, 1, 1), unread: scored(0.5, 1, 1), review: scored(1, 1, 0.25) };
  const r = inMotion({ ideas, threads, threadRice, projectReach: reach, today });
  assert.deepEqual(keys(r), [
    't:wait-old', // waiting longest
    't:wait-new',
    't:review', // 20 beats unread's 2.5 in the same tier
    't:unread',
    't:work-hi', // 20
    't:work-lo', // 5
    't:work-none',
    'quiet-idea', // quiet comes last, whatever its score
  ]);
});

test("an in-motion score is value for the effort left, with the idea's deadline push, said in its breakdown", () => {
  const ideas = [idea('a', { startedAs: 'A', deadline: '2026-12-15', rice: scored(2, 0.8, 0.5) })];
  const threads = [thread('A'), thread('B', { project: '/r/blog' })];
  const r = inMotion({ ideas, threads, threadRice: { B: scored(1, 1, 0.25, { reach: 10 }) }, projectReach: reach, today });
  const [a, b] = ['a', 't:B'].map((k) => r.items.find((m) => m.key === k));
  assert.equal(a.score.score, 24); // 5 × 2 × 0.8 ÷ 0.5 × 1.5
  assert.equal(a.score.remaining, true);
  assert.equal(breakdown(a.score), '5 × 2 × 80% ÷ 0.5 left × 1.5 due soon = 24');
  // A thread's own Reach wins over its project's; no deadline of its own.
  assert.equal(breakdown(b.score), '10 × 1 × 100% ÷ 0.25 left = 40');
  // Unscored until impact, confidence and effort; Reach is inherited.
  const none = inMotion({ ideas: [], threads: [thread('C')], threadRice: { C: { impact: 1 } }, projectReach: reach, today });
  assert.equal(none.items[0].score, null);
});

test('work in progress per project: how many in motion, their scores summed, and a note from three on', () => {
  const threads = [
    thread('A', { project: '/r/shop' }),
    thread('B', { project: '/r/shop' }),
    thread('C', { project: '/r/shop' }),
    thread('D', { project: '/r/blog' }),
    thread('E', { project: null }),
  ];
  const r = inMotion({ ideas: [], threads, threadRice: { A: scored(1, 1, 1), B: scored(2, 1, 1) }, projectReach: reach, today });
  const by = motionByProject(r.items);
  assert.deepEqual(by.get('/r/shop'), { count: 3, value: 15 });
  assert.deepEqual(by.get('/r/blog'), { count: 1, value: 0 });
  assert.deepEqual(by.get(null), { count: 1, value: 0 });
  assert.equal(wipNote(3, 'plantwise'), '3 already moving on plantwise');
  assert.equal(wipNote(2, 'plantwise'), null);
});

test("a thread's own score: a field set keeps the rest and drops a suggestion, accepting keeps it, an emptied one goes", () => {
  let rec = withThreadField(undefined, 'A', 'impact', 2);
  rec = withThreadField(rec, 'A', 'effort', 0.5);
  assert.deepEqual(rec, { A: { impact: 2, effort: 0.5 } });
  rec = { ...rec, B: { impact: 1, confidence: 1, effort: 1, suggested: true } };
  assert.deepEqual(withThreadField(rec, 'B', 'effort', 2).B, { impact: 1, confidence: 1, effort: 2 });
  assert.deepEqual(acceptThreads(rec, ['B', 'gone']).B, { impact: 1, confidence: 1, effort: 1 });
  assert.equal('gone' in acceptThreads(rec, ['gone']), false);
  const cleared = withThreadField(withThreadField(rec, 'A', 'impact', undefined), 'A', 'effort', undefined);
  assert.equal('A' in cleared, false);
});

test("pruned() drops a thread's score once it's archived or gone, and not before every machine's threads are in", () => {
  const s = {
    loaded: true,
    projects: {},
    worktrees: {},
    agents: { live: { archived: false }, shelved: { archived: true } },
  };
  const prefs = { threadRice: { live: scored(1, 1, 1), shelved: scored(1, 1, 1), gone: scored(1, 1, 1) } };
  assert.deepEqual(pruned(s, prefs).threadRice, { live: scored(1, 1, 1) });
  assert.equal(pruned({ ...s, hubs: { pc: { loaded: false } } }, prefs), prefs);
  assert.deepEqual(liveThreadRice(undefined, s.agents), undefined);
});

test('Suggest scores sends unscored work in motion with what it was asked, and its reply lands as suggested, never over a hand score', () => {
  const items = [
    { id: 'i-started', text: 'Cache the plant images', project: '/r/shop', prompt: 'Cache the plant images', deadline: '2026-12-20', score: null },
    { id: 't:T1', text: 'Sync Retry Backoff', project: '/r/shop', prompt: 'add exponential\nbackoff when a cart sync fails', score: null },
    { id: 't:T2', text: 'Already scored', project: '/r/shop', prompt: 'x', score: { score: 3 } },
  ];
  const moving = toSuggestMoving(items, 40);
  assert.deepEqual(moving.map((m) => m.id), ['i-started', 't:T1']);
  assert.deepEqual(toSuggestMoving(items, 1).map((m) => m.id), ['i-started']);
  const prompt = buildScorePrompt([{ repo: '/r/shop', name: 'plantwise', reach: 5 }], [], moving);
  assert.match(prompt, /effort is only what's left of the developer's time: answering the agent, reviewing and trying the result/);
  assert.match(prompt, /^- \[i-started\] Cache the plant images\n {2}project: plantwise, due 2026-12-20$/m);
  assert.match(prompt, /^- \[t:T1\] Sync Retry Backoff\n {2}asked: add exponential backoff when a cart sync fails\n {2}project: plantwise$/m);
  // With nothing in motion, the prompt is as it was.
  assert.doesNotMatch(buildScorePrompt([], [idea('a')]), /Already under way/);

  const reply = parseScoreReply('{"ideas":[{"id":"i-started","impact":2,"confidence":0.8,"effort":0.5},{"id":"t:T1","impact":1,"confidence":1,"effort":0.3},{"id":"t:T3","impact":3,"confidence":1,"effort":1}]}', [
    'i-started',
    't:T1',
    't:T3',
  ]);
  assert.equal(reply.ok, true);
  // The started idea takes it; without being named as in motion it doesn't.
  const ideas = [idea('i-started', { startedAs: 'T0' })];
  assert.deepEqual(mergeSuggested(ideas, reply.scores, reach, new Set(['i-started']))[0].rice, { impact: 2, confidence: 0.8, effort: 0.5, suggested: true });
  assert.equal(mergeSuggested(ideas, reply.scores, reach)[0].rice, undefined);
  // Threads: T1 suggested (snapped), T3 scored by hand meanwhile kept, unknown ones left out.
  const projectOf = (id) => ({ T1: '/r/shop', T3: '/r/shop' })[id];
  const rec = mergeThreadSuggested({ T3: scored(1, 0.5, 4) }, reply.scores, projectOf, reach);
  assert.deepEqual(rec, { T1: { impact: 1, confidence: 1, effort: 0.25, suggested: true }, T3: scored(1, 0.5, 4) });
});
