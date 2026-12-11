import test from 'node:test';
import assert from 'node:assert/strict';
import { CAREFUL_LINE, careLabel, careOf, reviewWanted, withCare, withCareLine } from '../src/nebula/care.ts';
import { pruned } from '../src/nebula/prune.ts';

test('Careful is always checked, Quick never, and Default follows the setting', () => {
  assert.equal(reviewWanted(undefined, 'careful'), true);
  assert.equal(reviewWanted(false, 'careful'), true);
  assert.equal(reviewWanted(true, 'quick'), false);
  assert.equal(reviewWanted(true, undefined), true);
  assert.equal(reviewWanted(false, undefined), false);
  assert.equal(reviewWanted(undefined, undefined), false);
});

test('a thread with no level, or one this build does not know, is Default', () => {
  const prefs = { careLevels: { A: 'careful', B: 'quick', C: 'paranoid', toString: 'careful' } };
  assert.equal(careOf(prefs, 'A'), 'careful');
  assert.equal(careOf(prefs, 'B'), 'quick');
  assert.equal(careOf(prefs, 'C'), undefined);
  assert.equal(careOf(prefs, 'D'), undefined);
  assert.equal(careOf({}, 'A'), undefined);
  assert.equal(careLabel('careful'), 'Careful');
  assert.equal(careLabel('quick'), 'Quick');
  assert.equal(careLabel(undefined), 'Default');
  assert.equal(careLabel(null), 'Default');
});

test('setting a level keeps the other prefs and threads, and Default clears it', () => {
  const prefs = { mode: 'dark', careLevels: { A: 'quick' } };
  const set = withCare(prefs, 'B', 'careful');
  assert.deepEqual(set, { mode: 'dark', careLevels: { A: 'quick', B: 'careful' } });
  assert.deepEqual(prefs.careLevels, { A: 'quick' }, 'the old prefs are left alone');
  assert.deepEqual(withCare(set, 'A', null).careLevels, { B: 'careful' });
  assert.deepEqual(withCare({}, 'A', 'quick').careLevels, { A: 'quick' });
});

test('a Careful task is asked to keep its PRs draft; others, and an empty prompt, are left alone', () => {
  assert.equal(withCareLine('fix the login  \n', 'careful'), `fix the login\n\n${CAREFUL_LINE}`);
  assert.match(CAREFUL_LINE, /draft/);
  assert.equal(withCareLine('fix the login', 'quick'), 'fix the login');
  assert.equal(withCareLine('fix the login', null), 'fix the login');
  assert.equal(withCareLine('  ', 'careful'), '  ');
});

test('a deleted thread\'s level is pruned with its other per-thread prefs', () => {
  const s = {
    loaded: true,
    projects: { p1: { id: 'p1', repo_path: '/r' } },
    worktrees: { w1: { id: 'w1', project_id: 'p1' } },
    agents: { A: { id: 'A', worktree_id: 'w1' } },
  };
  assert.deepEqual(pruned(s, { careLevels: { A: 'careful', gone: 'quick' } }).careLevels, { A: 'careful' });
});
