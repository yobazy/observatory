import test from 'node:test';
import assert from 'node:assert/strict';
import { askAbout, leftRows, newStalls } from '../src/nebula/deskLeft.ts';
import { wakes } from '../src/nebula/leadWake.ts';
import { eventLine } from '../src/nebula/lead.ts';
import { eventText, eventThread } from '../src/nebula/projectChat.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = 100 * DAY;
const git = (over = {}) => ({ branch: 'x', head: 'c1', upstream: null, upstreamGone: false, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, insertions: 0, deletions: 0, baseAhead: 0, lastCommit: { subject: 's', time: (NOW - 3 * DAY) / 1000 }, ...over });
const pr = (state, headOid = 'c1', over = {}) => ({ kind: 'found', at: 1, pr: { number: 12, state, headOid, checks: 'passing', review: null, conflicts: false, ...over } });
const none = { kind: 'none', at: 1 };

/** One worktree as the desk lists it: [lane, title, why, does], or null. */
function row({ branch = 'cart-sync', path = '/shop-worktrees/cart-sync', g = git(), p, threads = [], shown = false, reachable = true } = {}) {
  const rows = leftRows({
    worktrees: [{ id: 'w1', branch, path, is_main: false }],
    threads: threads.map((t, i) => ({ id: `a${i}`, name: 'Sequential Cart Sync', worktree_id: 'w1', archived: false, status_changed_at: NOW - 2 * DAY, ...t })),
    git: { w1: g },
    prs: { w1: p },
    shown: new Set(shown ? ['w1'] : []),
    reachable: () => reachable,
    now: NOW,
  });
  assert.ok(rows.length <= 1);
  const [r] = rows;
  return r ? [r.lane, r.title, r.why, r.does] : null;
}
const off = { status: 'disconnected', status_changed_at: NOW - 5 * MIN };

test('a thread cut off mid-work is stalled, with what it left behind', () => {
  const stalled = (g, p) => row({ g, p, threads: [off] });
  assert.deepEqual(stalled(git()), ['stalled', 'Sequential Cart Sync', 'Cut off mid-work, nothing committed', 'carry on']);
  assert.equal(stalled(git({ unstaged: 3, untracked: 1 }))[2], 'Cut off mid-work, 4 files not committed');
  assert.equal(stalled(git({ baseAhead: 1 }))[2], 'Cut off mid-work, 1 commit not in main');
  assert.equal(stalled(git({ baseAhead: 2 }), pr('open'))[2], 'Cut off mid-work, #12 checks pass');
  assert.equal(stalled(git({ unstaged: 1 }), pr('open', 'c1', { checks: 'failing' }))[2], 'Cut off mid-work, 1 file not committed, #12 checks failing');
  // Its folder gone, it can't carry on.
  assert.deepEqual(stalled({ error: 'x', missing: true }).slice(2), ['Cut off mid-work, and its folder is gone', null]);
  // Not known yet: nothing is said of it.
  assert.equal(stalled(null)[2], 'Cut off mid-work');
  // It's listed once, though its PR would put the branch in review.
  assert.equal(row({ threads: [off], p: pr('open'), shown: true })[0], 'stalled');
});

test("a machine out of reach isn't a stall, nor is a cut-off thread whose PR merged everything", () => {
  assert.equal(row({ threads: [off], reachable: false }), null);
  assert.deepEqual(row({ threads: [{ ...off, status_changed_at: NOW - 2 * DAY }], p: pr('merged'), g: git({ baseAhead: 3 }) }), ['left', 'cart-sync', '#12 merged, nothing left in it', 'remove']);
});

test('a worktree nobody is on says what is in it, and what can be done', () => {
  assert.deepEqual(row({ g: git({ unstaged: 1 }) }), ['left', 'cart-sync', '1 file not committed, no thread on it', 'start']);
  assert.deepEqual(row({ g: git({ baseAhead: 2 }), p: none }), ['left', 'cart-sync', '2 commits not in main, no pull request', 'start']);
  // gh not asked yet, or out of reach: it isn't said to have none.
  for (const p of [undefined, { kind: 'unavailable', reason: 'no network', at: 1 }]) assert.deepEqual(row({ g: git({ baseAhead: 2 }), p }), ['left', 'cart-sync', '2 commits not in main', 'ask']);
  // An open PR gone quiet is said as it stands.
  assert.deepEqual(row({ g: git({ baseAhead: 2 }), p: pr('open', 'c1', { checks: 'failing' }) }), ['left', 'cart-sync', '#12 checks failing, no thread on it', 'start']);
  assert.equal(row({ g: git({ baseAhead: 2 }), p: pr('draft') })[2], '#12 draft, no thread on it');
  assert.deepEqual(row({ p: pr('merged') }), ['left', 'cart-sync', '#12 merged, nothing left in it', 'remove']);
  assert.deepEqual(row({ g: git({ baseAhead: 2 }), p: pr('merged', 'c0') }), ['left', 'cart-sync', '#12 merged, but there are commits here it didn’t have', 'ask']);
  assert.deepEqual(row({ g: git({ baseAhead: 2 }), p: pr('closed') }), ['left', 'cart-sync', '#12 closed without merging, 2 commits not in main', 'ask']);
  assert.deepEqual(row({ g: git() }), ['left', 'cart-sync', 'Nothing in it that main doesn’t have', 'remove']);
  // Uncommitted work comes before a merge: never offered for removal.
  assert.equal(row({ g: git({ untracked: 1 }), p: pr('merged') })[3], 'start');
});

test('a detached worktree goes by its folder, and is offered for removal only when main has everything in it', () => {
  const at = { branch: 'detached @ 2f082e8', path: '/shop-worktrees/review-12/' };
  assert.deepEqual(row(at), ['left', 'review-12', 'On no branch, nothing in it that main doesn’t have', 'remove']);
  assert.deepEqual(row({ ...at, g: git({ baseAhead: 3 }) }), ['left', 'review-12', 'On no branch, 3 commits not in main', 'ask']);
});

test("what's in hand, only just left, or not known is not called left over", () => {
  assert.equal(row({ shown: true }), null);
  assert.equal(row({ threads: [{ status: 'running' }] }), null);
  // You read its thread today: still between turns.
  assert.equal(row({ threads: [{ status: 'finished', status_changed_at: NOW - 5 * 60 * MIN }], g: git({ unstaged: 1 }) }), null);
  assert.equal(row({ threads: [{ status: 'finished' }], g: git({ unstaged: 1 }) })[2], '1 file not committed, its thread has finished');
  assert.equal(row({ threads: [{ status: 'terminated' }], g: git({ unstaged: 1 }) })[2], '1 file not committed, its thread has stopped');
  // A thread that never started isn't at work.
  assert.equal(row({ threads: [{ status: 'fresh' }], g: git({ unstaged: 1 }) })[2], '1 file not committed, its thread never started');
  // Merged minutes ago: the app's own clean up has its turn first.
  assert.equal(row({ p: pr('merged'), threads: [{ status: 'finished', status_changed_at: NOW - 5 * MIN }] }), null);
  assert.equal(row({ g: git({ lastCommit: { subject: 's', time: (NOW - 5 * MIN) / 1000 } }) }), null);
  assert.equal(leftRows({ worktrees: [{ id: 'w1', branch: 'x', path: '/x', is_main: false }], threads: [], git: {}, prs: {}, shown: new Set(), reachable: () => true, now: NOW }).length, 0);
  assert.equal(row({ g: git({ baseAhead: null }) }), null);
  assert.deepEqual(row({ g: { error: 'gone', missing: true } }), ['left', 'cart-sync', 'Its folder is gone', null]);
});

test('a stall is news once it has held a moment, once per stall, over a restart too', () => {
  const a = { id: 'a1', status: 'disconnected', archived: false, status_changed_at: NOW - 5 * MIN };
  const seen = new Map();
  const look = (told, at, agents = [a]) => newStalls(agents, told, seen, at).map((x) => x.id);
  assert.deepEqual(look({}, NOW), []);
  assert.deepEqual(look({}, NOW + 19_000), []);
  assert.deepEqual(look({}, NOW + 20_000), ['a1']);
  assert.deepEqual(look({ a1: a.status_changed_at }, NOW + 40_000), []);
  // Picked up, then cut off again.
  assert.deepEqual(look({ a1: a.status_changed_at }, NOW + 50_000, [{ ...a, status: 'running' }]), []);
  const again = { ...a, status_changed_at: NOW + 55_000 };
  look({ a1: a.status_changed_at }, NOW + 60_000, [again]);
  assert.deepEqual(look({ a1: a.status_changed_at }, NOW + 80_000, [again]), ['a1']);
  // Old, or archived: not news.
  seen.clear();
  const old = [{ ...a, status_changed_at: NOW - 2 * DAY }, { ...a, id: 'a2', archived: true }];
  look({}, NOW, old);
  assert.deepEqual(look({}, NOW + 60_000, old), []);
});

test('a stall wakes the lead, whoever started the thread, and reads plainly', () => {
  assert.equal(wakes({ kind: 'stalled', threadId: 'other' }, { started: () => false, nudged: () => false }), true);
  const line = eventLine({ kind: 'stalled', title: 'Cart Sync', branch: 'cart-sync', agentId: 'a1', need: 'cut off mid-work, nothing committed' });
  assert.equal(line, '[observatory] stalled: Cart Sync on cart-sync (agent a1): cut off mid-work, nothing committed');
  assert.equal(eventThread(line), 'a1');
  assert.equal(eventText(line), 'Cart Sync stalled: cut off mid-work, nothing committed');
});

test('the main checkout is never left over, and a thread cut off in it is stalled', () => {
  const main = (threads) => leftRows({ worktrees: [{ id: 'w0', branch: 'main', path: '/shop', is_main: true }], threads, git: { w0: git({ unstaged: 4 }) }, prs: {}, shown: new Set(), reachable: () => true, now: NOW }).map((r) => [r.lane, r.why]);
  assert.deepEqual(main([]), []);
  // The files changed there may be anyone's.
  assert.deepEqual(main([{ id: 'a1', name: 'Slugs', worktree_id: 'w0', archived: false, ...off }]), [['stalled', 'Cut off mid-work']]);
});

test("the lead is asked to remove what it may, and to say so when it can't", () => {
  const ask = (o) => askAbout('review-12', 'On no branch, 3 commits not in main', { path: '/shop-worktrees/review-12', machine: null, mayRemove: true, ...o });
  assert.equal(ask({}), "Look at what's left in the worktree review-12 (/shop-worktrees/review-12): on no branch, 3 commits not in main. Has its work landed? If it has, remove it. If not, tell me what's in it and what you'd do.");
  assert.match(ask({ mayRemove: false, machine: 'pc' }), /\(\/shop-worktrees\/review-12 on pc\).*If it has, say so, and I'll remove it\./);
});

test('a merged worktree its machine keeps says why, and one with work left in it only what is in it', () => {
  const rows = (g) =>
    leftRows({
      worktrees: [{ id: 'w1', branch: 'cart-sync', path: '/shop-worktrees/cart-sync', is_main: false }],
      threads: [],
      git: { w1: g },
      prs: { w1: pr('merged') },
      shown: new Set(),
      reachable: () => true,
      kept: () => 'it has a file git ignores, .env',
      now: NOW,
    });
  assert.equal(rows(git({ baseAhead: 1 }))[0].stays, 'it has a file git ignores, .env');
  assert.equal(rows(git({ baseAhead: 1, unstaged: 1 }))[0].stays, undefined);
});
