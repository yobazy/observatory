import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptThreads,
  foldedLine,
  foldMotion,
  inMotion,
  liveThreadRice,
  motionByProject,
  motionOf,
  prOwners,
  RECENT_MS,
  threadKey,
  wipNote,
  withMotionField,
  withThreadField,
} from '../src/nebula/riceMotion.ts';
import { awayAgents, needsYou } from '../src/nebula/inboxFeed.ts';
import { breakdown, rank } from '../src/nebula/rice.ts';
import { buildScorePrompt, mergeSuggested, mergeThreadSuggested, parseScoreReply, toSuggestMoving } from '../src/nebula/riceSuggest.ts';
import { pruned } from '../src/nebula/prune.ts';

const today = '2026-12-14';
const now = 1_000 * 86_400_000;
const reach = { '/r/shop': 5, '/r/blog': 2 };
const idea = (id, o = {}) => ({ id, text: `idea ${id}`, project: '/r/shop', createdAt: 1, ...o });
const thread = (id, o = {}) => ({ id, name: `thread ${id}`, project: '/r/shop', status: 'running', unseen: false, archived: false, since: now - 1000, prompted: true, ...o });
const scored = (impact, confidence, effort, o = {}) => ({ impact, confidence, effort, ...o });
const motion = (o) => inMotion({ ideas: [], threads: [], projectReach: reach, today, now, ...o });
const keys = (r) => r.items.map((m) => m.key);

test('a started idea stays in motion while its thread is live, and lands (not done) once archived or its PR merged', () => {
  const ideas = [
    idea('w', { startedAs: 'A' }), // its thread asks you something
    idea('q', { startedAs: 'B' }), // finished and read, no PR: quiet but live
    idea('x', { startedAs: 'C' }), // archived
    idea('m', { startedAs: 'D' }), // its branch's PR merged
    idea('d', { startedAs: 'E', doneAt: 5 }), // done by hand
    idea('o'), // open, not started: Do next's, not In motion's
    idea('s', { startedAs: 'dispatch' }), // sent to Dispatch: no thread to follow
  ];
  const threads = [
    thread('A', { status: 'needs_feedback' }),
    thread('B', { status: 'finished' }),
    thread('C', { status: 'finished', archived: true, archivedAt: now - 500 }),
    thread('D', { status: 'finished', merged: true }),
    thread('E'),
  ];
  const r = motion({ ideas, threads });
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
  // Do next's ranking is as it was: started ideas aren't in it.
  assert.deepEqual(
    rank([idea('o', { rice: scored(1, 1, 1) }), idea('w', { startedAs: 'A', rice: scored(3, 1, 0.25) })], reach, today).map((x) => x.idea.id),
    ['o'],
  );
});

test("an idea marked done keeps its thread: it doesn't come back as a thread of its own", () => {
  const r = motion({ ideas: [idea('d', { startedAs: 'E', doneAt: 5 })], threads: [thread('E')] });
  assert.deepEqual(keys(r), []);
  assert.deepEqual(r.landed, []);
});

test("started ideas from long ago stay off unless their thread is still live; landed ones too", () => {
  const old = now - RECENT_MS - 1;
  const ideas = [
    idea('quiet-old', { startedAs: 'A' }),
    idea('quiet-new', { startedAs: 'B' }),
    idea('working-old', { startedAs: 'C' }),
    idea('archived-old', { startedAs: 'D' }),
    idea('archived-new', { startedAs: 'E' }),
  ];
  const threads = [
    thread('A', { status: 'finished', since: old }),
    thread('B', { status: 'finished' }),
    thread('C', { status: 'running', since: old }),
    thread('D', { status: 'finished', archived: true, since: old, archivedAt: old }),
    thread('E', { status: 'finished', archived: true, since: old, archivedAt: now - 1000 }),
  ];
  const r = motion({ ideas, threads });
  assert.deepEqual(keys(r).sort(), ['quiet-new', 'working-old']);
  assert.deepEqual(r.landed.map((l) => l.idea.id), ['archived-new']);
});

test("a thread is in motion by the Inbox's rule: waiting, unread (stopped too), working once prompted, a PR open, or flagged to follow up", () => {
  const m = (o) => motionOf(thread('T', o), false);
  assert.equal(m({ status: 'running' }), 'working');
  assert.equal(m({ status: 'fresh' }), 'working');
  assert.equal(m({ status: 'fresh', prompted: false }), null); // never asked anything
  assert.equal(m({ status: 'needs_feedback' }), 'waiting');
  assert.equal(m({ status: 'finished', unseen: true }), 'unread');
  assert.equal(m({ status: 'terminated', unseen: true }), 'unread'); // stopped, not read: the Inbox counts it
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'open', checks: 'failing' } }), 'review');
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'draft', checks: 'none' } }), 'review');
  assert.equal(m({ status: 'finished', followUp: true }), 'followup');
  assert.equal(m({ status: 'finished' }), null);
  assert.equal(m({ status: 'terminated' }), null);
  assert.equal(m({ status: 'finished', pr: { number: 3, state: 'closed', checks: 'none' } }), null);
  assert.equal(m({ status: 'needs_feedback', merged: true }), null);
  assert.equal(m({ status: 'running', archived: true }), null);
  // A started idea's thread stays, quiet, when it's done or stopped.
  assert.equal(motionOf(thread('T', { status: 'terminated' }), true), 'idle');
  // The Inbox reads the same rule.
  const agents = [thread('w', { status: 'needs_feedback' }), thread('u', { status: 'terminated', unseen: true, status_changed_at: 5 })];
  assert.deepEqual(agents.map((a) => needsYou(a)), ['waiting', 'unread']);
  assert.deepEqual(awayAgents(agents, 0).map((a) => a.id), ['u']);
});

test("a branch's PR goes on its newest live thread only", () => {
  const owners = prOwners([
    { id: 'old', worktree_id: 'w1', archived: false, status_changed_at: 10 },
    { id: 'new', worktree_id: 'w1', archived: false, status_changed_at: 20 },
    { id: 'gone', worktree_id: 'w1', archived: true, status_changed_at: 30 },
    { id: 'solo', worktree_id: 'w2', archived: false, status_changed_at: 5 },
  ]);
  assert.deepEqual([...owners], [
    ['w1', 'new'],
    ['w2', 'solo'],
  ]);
});

test('in motion: what needs you first, then by score for the effort left, unscored after', () => {
  const threads = [
    thread('work-hi', { status: 'running' }),
    thread('work-lo', { status: 'running' }),
    thread('work-none', { status: 'running' }),
    thread('unread', { status: 'finished', unseen: true }),
    thread('review', { status: 'finished', pr: { number: 4, state: 'open', checks: 'pending' }, since: now - 5000 }),
    thread('wait-new', { status: 'needs_feedback', since: now - 300 }),
    thread('wait-old', { status: 'needs_feedback', since: now - 400 }),
    thread('quiet', { status: 'finished' }),
  ];
  const ideas = [idea('quiet-idea', { startedAs: 'quiet', rice: scored(3, 1, 0.25, { left: 0.25 }) })];
  const left = (i, c, l) => ({ impact: i, confidence: c, left: l });
  const threadRice = { 'work-hi': left(2, 1, 0.5), 'work-lo': left(1, 1, 1), unread: left(0.5, 1, 1), review: left(1, 1, 0.25) };
  const r = motion({ ideas, threads, threadRice });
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
  // The list shows what needs you and what's scored; the rest folds.
  const { shown, folded } = foldMotion(r.items);
  assert.deepEqual(folded.map((m) => m.key), ['t:work-none']);
  assert.equal(shown.length, 7);
  assert.equal(foldedLine([...folded, { motion: 'idle' }]), '+1 working · 1 quiet');
  // Little room: what's scored stays, the unscored ones that need you fold and are counted.
  const few = foldMotion([{ key: 'a', motion: 'waiting' }, { key: 'b', motion: 'unread' }, { key: 'c', motion: 'review', score: {} }, { key: 'd', motion: 'waiting' }], 1);
  assert.deepEqual(few.shown.map((m) => m.key), ['a', 'c']);
  assert.equal(foldedLine(few.folded), '+2 need you');
});

test("in motion, Effort is what's left: kept as `left`, the idea's estimate dashed until then and untouched by edits", () => {
  const started = idea('a', { startedAs: 'A', deadline: '2026-12-15', rice: scored(2, 0.8, 4) });
  const threads = [thread('A'), thread('B', { project: '/r/blog' }), thread('C')];
  const r = motion({ ideas: [started], threads, threadRice: { B: { reach: 10, impact: 1, confidence: 1, left: 0.25 }, C: scored(1, 1, 1) } });
  const at = (k) => r.items.find((m) => m.key === k);
  // The estimate stands in, dashed: 5 × 2 × 0.8 ÷ 4 × 1.5.
  assert.equal(at('a').leftInherited, true);
  assert.equal(breakdown(at('a').score), '5 × 2 × 80% ÷ 4 left × 1.5 due soon = 3');
  // A thread's own Reach wins over its project's; it has no deadline.
  assert.equal(breakdown(at('t:B').score), '10 × 1 × 100% ÷ 0.25 left = 40');
  // A thread has no estimate to stand in: without `left` it's unscored.
  assert.equal(at('t:C').score, null);

  // Setting the effort left leaves the estimate, and drops a suggestion.
  const rice = withMotionField({ ...started.rice, suggested: true }, 'effort', 0.5);
  assert.deepEqual(rice, { impact: 2, confidence: 0.8, effort: 4, left: 0.5 });
  const after = motion({ ideas: [{ ...started, rice }], threads });
  assert.equal(after.items.find((m) => m.key === 'a').score.score, 24);
  // Reopened, it ranks in Do next by its estimate, not what was left.
  const reopened = { ...started, rice, startedAs: null };
  assert.equal(rank([reopened], reach, today)[0].score.score, 3);
});

test('work in progress per project: how many in motion, of each state, the best score, and a note from three on', () => {
  const threads = [
    thread('A', { project: '/r/shop' }),
    thread('B', { project: '/r/shop', status: 'needs_feedback' }),
    thread('C', { project: '/r/shop' }),
    thread('D', { project: '/r/blog' }),
    thread('E', { project: null }),
  ];
  const r = motion({ threads, threadRice: { A: { impact: 1, confidence: 1, left: 1 }, B: { impact: 2, confidence: 1, left: 1 } } });
  const by = motionByProject(r.items);
  assert.deepEqual(by.get('/r/shop'), { count: 3, best: 10, by: { waiting: 1, working: 2 } });
  assert.deepEqual(by.get('/r/blog'), { count: 1, best: null, by: { working: 1 } });
  assert.deepEqual(by.get(null), { count: 1, best: null, by: { working: 1 } });
  assert.equal(wipNote(3, 'plantwise'), '3 already moving on plantwise');
  assert.equal(wipNote(2, 'plantwise'), null);
});

test("a thread's own score: a field set keeps the rest and drops a suggestion, accepting keeps it, an emptied one goes", () => {
  let rec = withThreadField(undefined, 'A', 'impact', 2);
  rec = withThreadField(rec, 'A', 'effort', 0.5);
  assert.deepEqual(rec, { A: { impact: 2, left: 0.5 } });
  rec = { ...rec, B: { impact: 1, confidence: 1, left: 1, suggested: true } };
  assert.deepEqual(withThreadField(rec, 'B', 'effort', 2).B, { impact: 1, confidence: 1, left: 2 });
  assert.deepEqual(acceptThreads(rec, ['B', 'gone']).B, { impact: 1, confidence: 1, left: 1 });
  assert.equal('gone' in acceptThreads(rec, ['gone']), false);
  const cleared = withThreadField(withThreadField(rec, 'A', 'impact', undefined), 'A', 'effort', undefined);
  assert.equal('A' in cleared, false);
});

test("pruned() keeps an archived thread's score and drops a gone one's, and not before every machine's threads are in", () => {
  const s = {
    loaded: true,
    projects: {},
    worktrees: {},
    agents: { live: { archived: false }, shelved: { archived: true } },
  };
  const one = { impact: 1, confidence: 1, left: 1 };
  const prefs = { threadRice: { live: one, shelved: one, gone: one } };
  assert.deepEqual(pruned(s, prefs).threadRice, { live: one, shelved: one });
  assert.equal(pruned({ ...s, hubs: { pc: { loaded: false } } }, prefs), prefs);
  assert.deepEqual(liveThreadRice(undefined, s.agents), undefined);
});

test("Suggest scores sends unscored work in motion with what it was asked, and its reply lands as the effort left, never over a hand score or an idea's estimate", () => {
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
  // The started idea takes it as what's left, its estimate kept; not named as in motion, it doesn't.
  const ideas = [idea('i-started', { startedAs: 'T0', rice: { effort: 4 } })];
  assert.deepEqual(mergeSuggested(ideas, reply.scores, reach, new Set(['i-started']))[0].rice, { effort: 4, impact: 2, confidence: 0.8, left: 0.5, suggested: true });
  assert.deepEqual(mergeSuggested(ideas, reply.scores, reach)[0].rice, { effort: 4 });
  // Threads: T1 suggested (snapped), T3 scored by hand meanwhile kept, unknown ones left out.
  const projectOf = (id) => ({ T1: '/r/shop', T3: '/r/shop' })[id];
  const hand = { impact: 1, confidence: 0.5, left: 4 };
  const rec = mergeThreadSuggested({ T3: hand }, reply.scores, projectOf, reach);
  assert.deepEqual(rec, { T1: { impact: 1, confidence: 1, left: 0.25, suggested: true }, T3: hand });
});
