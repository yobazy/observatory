// One row per piece of work (S161), in the lists' own rules: each is given
// the same builder and reviewer and has to say what needs you, once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asOne, itemsOf } from '../src/nebula/workItems.ts';
import { stageCards } from '../src/nebula/stages.ts';
import { leftRows } from '../src/nebula/deskLeft.ts';
import { counts } from '../src/nebula/threadsPage.ts';
import { feedItems, inboxFeed } from '../src/nebula/inboxFeed.ts';
import { closable, CLOSE_AFTER_MS, toRead } from '../src/nebula/autoclose.ts';
import { foldRows, foldTasks, hostGroups } from '../src/nebula/hostItems.ts';
import { groupThreads } from '../src/nebula/projectThreads.ts';
import { byState, tasksAcross } from '../src/nebula/taskStates.ts';

const DAY = 24 * 3600_000;
const NOW = 100 * DAY;
const REVIEW = 'Review PR #12 as a fresh reviewer: read the diff';

/** The builder `b`, its reviewer `r` and a second worker `w`, on one branch. */
const thread = (id, status, over = {}) => ({
  id, worktree_id: 'w1', name: { b: 'Cart Sync', r: 'Review PR #12', w: 'Cart Tests' }[id], status, unseen: false, archived: false, archived_at: 0, alive: true,
  status_changed_at: NOW - 1000, kind: 'claude', session_id: `s-${id}`, sort_order: 0, recent_prompts: [{ text: id === 'r' ? REVIEW : 'Do it', submitted_at: { b: 1, r: 2, w: 3 }[id] }], ...over,
});
const G = { key: 'b', worktree: 'w1', builder: 'b', reviewers: ['r'] };
const groups = new Map([['b', G], ['r', G], ['w', { key: 'w', worktree: 'w1', builder: 'w', reviewers: [] }]]);
const pr = (over = {}) => ({ number: 12, url: 'https://x/pull/12', title: 't', state: 'open', checks: 'passing', failing: [], review: null, conflicts: false, threads: [], headOid: 'c1', ...over });

test('an item as one thread has the builder\'s name, the asking thread\'s status and id, and any unread', () => {
  const one = (b, r) => {
    const o = asOne(itemsOf([b, r], groups)[0]);
    return [o.id, o.name, o.status, o.unseen];
  };
  assert.deepEqual(one(thread('b', 'finished', { unseen: true }), thread('r', 'needs_feedback')), ['r', 'Cart Sync', 'needs_feedback', true]);
  assert.deepEqual(one(thread('b', 'finished'), thread('r', 'running')), ['b', 'Cart Sync', 'running', false]);
  assert.deepEqual(one(thread('b', 'running'), thread('r', 'terminated', { unseen: true })), ['r', 'Cart Sync', 'terminated', true]);
});

test('on Stages, a review under way is In review; one that asks, or left something, is Needs you and opens the review', () => {
  const card = (threads, open = []) => {
    const [c] = stageCards({ worktrees: [{ id: 'w1', project_id: 'p', branch: 'x', is_main: false }], threads, prs: { w1: pr() }, lastCommit: {}, staleMs: 7 * DAY, now: NOW, groups, asks: { open: (id) => open.includes(id) } });
    return [c.stage, c.thread.id, c.opens.id, c.threads];
  };
  const b = thread('b', 'finished');
  assert.deepEqual(card([b, thread('r', 'running')]), ['review', 'b', 'b', 1]);
  assert.deepEqual(card([b, thread('r', 'needs_feedback')]), ['needs', 'b', 'r', 1]);
  assert.deepEqual(card([b, thread('r', 'finished', { unseen: true })], ['r']), ['needs', 'b', 'r', 1]);
  // It only finished: the pull request has moved on, and nothing is asked.
  assert.deepEqual(card([b, thread('r', 'finished', { unseen: true })]), ['ready', 'b', 'r', 1]);
  assert.deepEqual(card([thread('b', 'finished', { unseen: true }), thread('r', 'running')]), ['needs', 'b', 'b', 1]);
  assert.deepEqual(card([thread('b', 'running'), thread('r', 'finished')]), ['working', 'b', 'b', 1]);
  // Another worker's question isn't lost behind them.
  assert.deepEqual(card([b, thread('r', 'running'), thread('w', 'needs_feedback')]), ['needs', 'w', 'w', 2]);
});

test('on the desk, a cut-off piece of work is one Stalled row, for the thread that has to go on', () => {
  const git = { head: 'c1', staged: 0, unstaged: 0, untracked: 0, conflicted: 0, baseAhead: 1, lastCommit: { time: 1 } };
  const stalled = (...threads) =>
    leftRows({ worktrees: [{ id: 'w1', branch: 'x', path: '/w/x', is_main: false }], threads, git: { w1: git }, prs: { w1: { kind: 'found', at: 1, pr: pr() } }, shown: new Set(['w1']), reachable: () => true, now: NOW, groups })
      .filter((r) => r.lane === 'stalled')
      .map((r) => [r.agent, r.title, r.why]);
  const off = (id) => thread(id, 'disconnected');
  assert.deepEqual(stalled(off('b'), off('r')), [['b', 'Cart Sync', 'Cut off mid-work, #12 checks pass']]);
  assert.deepEqual(stalled(thread('b', 'finished'), off('r')), [['r', 'Cart Sync', 'Its review was cut off, #12 checks pass']]);
  // The other one is at work on it.
  assert.deepEqual(stalled(thread('b', 'running'), off('r')), []);
  assert.deepEqual(stalled(off('b'), off('r'), off('w')).map((r) => r[0]), ['b', 'w']);
});

test('the Threads page has one row for it, in the tab of whichever thread is loudest', () => {
  const page = (...threads) => {
    const s = { threads, projects: { p: { id: 'p', name: 'shop' } }, worktrees: { w1: { project_id: 'p', branch: 'x' } }, machineOf: {}, prs: {}, twins: new Map(), groups };
    const n = counts(s, { project: null, machine: null });
    return [n.active, n.needs, n.working, n.archived];
  };
  assert.deepEqual(page(thread('b', 'finished'), thread('r', 'running')), [1, 0, 1, 0]);
  assert.deepEqual(page(thread('b', 'running'), thread('r', 'needs_feedback')), [1, 1, 0, 0]);
  // A review put away is listed as archived, apart from the work still open.
  assert.deepEqual(page(thread('b', 'running'), thread('r', 'finished', { archived: true })), [1, 0, 1, 1]);
});

test('the Inbox has one row for it, the most urgent, and says how many more', () => {
  const b = thread('b', 'finished', { unseen: true });
  const feed = feedItems(inboxFeed([thread('r', 'needs_feedback')], [b, thread('w', 'finished', { unseen: true })], []), (a) => groups.get(a.id).key);
  assert.deepEqual(feed.map((r) => [r.kind, r.agent.id, r.rest.map((x) => x.agent.id)]), [['waiting', 'r', ['b']], ['finished', 'w', []]]);
});

test('finished work closes whole: the review goes with its builder, and holds it while it has something for you', () => {
  const old = { status_changed_at: NOW - CLOSE_AFTER_MS };
  const closes = (b, r, tones, asks = false) => {
    const s = { loaded: true, agents: { b, r }, selectedSession: null, queue: {}, prefs: {} };
    const last = (NOW - CLOSE_AFTER_MS) / 1000;
    return closable(s, NOW, (a) => (tones[a.id] === undefined ? null : { tone: tones[a.id], last }), { groups, asks: () => asks });
  };
  const b = thread('b', 'finished', old);
  const r = thread('r', 'finished', { ...old, unseen: true });
  assert.deepEqual(closes(b, r, { b: 'done', r: 'done' }), ['b', 'r']);
  assert.deepEqual(closes(b, r, { b: 'done', r: 'wait' }), []);
  assert.deepEqual(closes(b, r, { b: 'done', r: null }), []);
  assert.deepEqual(closes(b, { ...r, unseen: false }, { b: 'done', r: null }), ['b', 'r']);
  // You read it, and it asked you something you haven't answered, or that isn't known.
  for (const asks of [true, null]) assert.deepEqual(closes(b, { ...r, unseen: false }, { b: 'done', r: null }, asks), []);
  // Its log not read: not known to be safe.
  assert.deepEqual(closes(b, { ...r, unseen: false }, { b: 'done' }), []);
  assert.deepEqual(closes(b, thread('r', 'needs_feedback', old), { b: 'done', r: 'done' }), []);
  // A review isn't closed out of work that's still going.
  assert.deepEqual(closes(thread('b', 'running'), r, { r: 'done' }), []);
  assert.deepEqual(closes({ ...b, archived: true }, r, { r: 'done' }), ['r']);
  const fresh = { loaded: true, agents: { b, r: { ...r, status_changed_at: NOW } }, selectedSession: null, queue: {}, prefs: {} };
  assert.deepEqual(toRead(fresh, NOW, { groups }).map((a) => a.id), ['b', 'r']);
});

// ---- the phone ----

const world = (...threads) => ({ projects: { p: { id: 'p', name: 'shop', repo_path: '/shop', sort_order: 0 } }, worktrees: { w1: { id: 'w1', project_id: 'p', branch: 'x', is_main: false, path: '/w/x', sort_order: 0 } }, agents: Object.fromEntries(threads.map((t) => [t.id, t])) });
/** The Tasks tab's rows: [state, name, the thread a tap opens, from its review, stage]. */
function tasks(threads, { decisions = [], limited = [] } = {}) {
  const m = { hostId: 'pc', name: 'pc', world: world(...threads) };
  const prOf = () => pr();
  const all = tasksAcross({ machines: [m], decisions, limited: new Set(limited), now: NOW });
  return foldTasks(all, [m], () => hostGroups('pc', m.world, prOf), prOf).map((t) => [t.state, t.agent.name, t.agent.id, t.item.fromReview, t.item.stage?.stage ?? null]);
}

test('on the phone a builder and its review are one task, and whatever asks, asks from the one row', () => {
  assert.deepEqual(tasks([thread('b', 'finished'), thread('r', 'running')]), [['working', 'Cart Sync', 'b', true, 'review']]);
  assert.deepEqual(tasks([thread('b', 'running'), thread('r', 'needs_feedback')]), [['ready', 'Cart Sync', 'r', true, 'review']]);
  assert.deepEqual(tasks([thread('b', 'running'), thread('r', 'finished')], { decisions: ['pc/r'] }), [['ready', 'Cart Sync', 'r', true, 'building']]);
  assert.deepEqual(tasks([thread('b', 'finished', { unseen: true }), thread('r', 'running')], { limited: ['pc/b'] }), [['stopped', 'Cart Sync', 'b', false, 'review']]);
  // A review that finished for its builder isn't news (S188); one you wrote to is, and opens itself.
  assert.deepEqual(tasks([thread('b', 'finished'), thread('r', 'finished', { unseen: true })]).map((t) => t.slice(0, 3)), [['resolved', 'Cart Sync', 'b']]);
  const yours = [{ text: REVIEW, submitted_at: 1 }, { text: 'and the tests?', submitted_at: 2 }];
  assert.deepEqual(tasks([thread('b', 'finished'), thread('r', 'finished', { unseen: true, recent_prompts: yours })]).map((t) => t.slice(0, 3)), [['ready', 'Cart Sync', 'r']]);
  // What's put away doesn't list beside what's open.
  assert.deepEqual(tasks([thread('b', 'running'), thread('r', 'finished', { archived: true, archived_at: NOW - 1 })]).length, 1);
  assert.deepEqual(tasks([thread('b', 'finished', { archived: true, archived_at: NOW }), thread('r', 'finished', { archived: true, archived_at: NOW })]).map((t) => t[0]), ['resolved']);
});

test('the phone keeps every thread that needs you, whatever the two are doing', () => {
  const statuses = ['running', 'fresh', 'finished', 'terminated', 'disconnected', 'needs_feedback'];
  for (const a of statuses) for (const b of statuses) {
    const rows = tasks([thread('b', a), thread('r', b)]);
    assert.equal(rows.length, 1, `${a} ${b}`);
    if (a === 'needs_feedback' || b === 'needs_feedback') assert.deepEqual([rows[0][0], rows[0][2]], ['ready', a === 'needs_feedback' ? 'b' : 'r'], `${a} ${b}`);
  }
});

test('a project on the phone lists it once, with every thread archiving it takes along', () => {
  const m = { hostId: 'pc', name: 'pc', world: world(thread('b', 'finished'), thread('r', 'running'), thread('w', 'running')) };
  const prOf = () => pr();
  const list = foldRows(groupThreads([{ hostId: 'pc', projectId: 'p' }], [m]), [m], () => hostGroups('pc', m.world, prOf), prOf);
  assert.deepEqual(list.map((r) => [r.agent.name, r.agent.status, r.item.members.map((t) => t.id)]).sort(), [['Cart Sync', 'running', ['b', 'r']], ['Cart Tests', 'running', ['w']]]);
  // What the row's actions go to: each thread as it is, never one's id with the other's status.
  const cart = list.find((r) => r.agent.name === 'Cart Sync').item;
  assert.deepEqual([cart.lead.id, cart.lead.status, cart.shown.id, cart.shown.status], ['b', 'finished', 'r', 'running']);
  // The branch's pull request is told of the work it's about, not of the other.
  assert.deepEqual(list.map((r) => r.item.stage?.stage ?? null).sort(), ['review', null].sort());
});
