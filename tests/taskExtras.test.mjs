import test from 'node:test';
import assert from 'node:assert/strict';
import { draftFor, keepDraft, threadOnIssue, withDropped } from '../src/nebula/taskExtras.ts';

function store() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}

test('a task closed unstarted is kept per project, and starting it forgets it', () => {
  const s = store();
  keepDraft('p1', 'fix the login redirect', s, 1);
  keepDraft('p2', 'other', s, 2);
  assert.equal(draftFor('p1', s), 'fix the login redirect');
  assert.equal(draftFor('p2', s), 'other');
  keepDraft('p1', '', s, 3);
  assert.equal(draftFor('p1', s), '');
  keepDraft('p2', '   ', s, 4);
  assert.equal(draftFor('p2', s), '');
});

test('only the newest twenty drafts are kept', () => {
  const s = store();
  for (let i = 0; i < 25; i++) keepDraft(`p${i}`, `task ${i}`, s, i);
  assert.equal(draftFor('p0', s), '');
  assert.equal(draftFor('p4', s), '');
  assert.equal(draftFor('p5', s), 'task 5');
  assert.equal(draftFor('p24', s), 'task 24');
});

test('a broken draft store reads as empty', () => {
  assert.equal(draftFor('p1', { getItem: () => '{not json' }), '');
});

test("the live thread on a linked issue is found, a trailing slash aside, and an archived one isn't", () => {
  const a = (id, issue_url, archived = false) => ({ id, name: id, issue_url, archived });
  const agents = { x: a('x', 'https://github.com/o/r/issues/12', true), y: a('y', 'https://github.com/o/r/issues/12/'), z: a('z', null) };
  assert.equal(threadOnIssue(agents, 'https://github.com/o/r/issues/12')?.id, 'y');
  assert.equal(threadOnIssue(agents, 'https://github.com/o/r/issues/13'), null);
  assert.equal(threadOnIssue(agents, null), null);
  assert.equal(threadOnIssue({ x: agents.x }, 'https://github.com/o/r/issues/12'), null);
});

test('dropped files go into the task quoted, after a space', () => {
  assert.equal(withDropped('', ['/tmp/a.png']), '/tmp/a.png');
  assert.equal(withDropped('look at', ['/tmp/a b.png', '/tmp/c.png']), "look at '/tmp/a b.png' /tmp/c.png");
  assert.equal(withDropped('look at ', ['/tmp/c.png']), 'look at /tmp/c.png');
  assert.equal(withDropped('same', []), 'same');
});
