import test from 'node:test';
import assert from 'node:assert/strict';
import { holdsOf, shouldTell } from '../src/nebula/autocleanHolds.ts';

test('everything the app holds a thread or worktree for is told, and nothing that holds nothing', () => {
  assert.deepEqual(
    holdsOf({
      pinned: { w1: ['a1', 'a2'] },
      followUps: { a3: 5, a4: 6 },
      // The app flagged a4 itself.
      autoFollowUps: { a4: 6 },
      reminders: ['a5'],
      drafts: { a6: 'and the docs', a7: '  ' },
      queue: { a8: [{ text: 'then commit' }], a9: [] },
      leads: ['l1'],
      notes: { '/shop-worktrees/fix': 'waiting for legal', '/shop-worktrees/old': '' },
      open: 'a1',
    }),
    [
      { agent: 'a1', why: 'pinned' },
      { agent: 'a2', why: 'pinned' },
      { agent: 'a3', why: 'flagged' },
      { agent: 'a5', why: 'reminder' },
      { agent: 'a6', why: 'draft' },
      { agent: 'a8', why: 'queued' },
      { agent: 'l1', why: 'lead' },
      { path: '/shop-worktrees/fix', why: 'note' },
      { agent: 'a1', why: 'open' },
    ],
  );
  assert.deepEqual(holdsOf({}), []);
});

test('a machine hears a change at once, an open thread each minute, and one it missed a minute later', () => {
  const MIN = 60_000;
  const last = { key: 'k', at: 0, ok: true };
  assert.equal(shouldTell(undefined, 'k', false, 0), true);
  assert.equal(shouldTell(last, 'k2', false, 1), true);
  assert.equal(shouldTell(last, 'k', false, 9 * MIN), false);
  assert.equal(shouldTell(last, 'k', false, 10 * MIN), true);
  assert.equal(shouldTell(last, 'k', true, MIN), true);
  assert.equal(shouldTell({ ...last, ok: false }, 'k2', false, MIN - 1), false);
  assert.equal(shouldTell({ ...last, ok: false }, 'k', false, MIN), true);
});
