import test from 'node:test';
import assert from 'node:assert/strict';
import { mayHaveMoved, needsSession, sessionFound, ulidMs, withFoundSession } from '../src/nebula/codexSession.ts';

const agent = (over = {}) => ({ id: '01MA0ZG6KYT1C7S77HEC3YHSXC', kind: 'codex', session_id: null, archived: false, ...over });

test('a ULID gives the time it was made', () => {
  // The pc thread from nebula#221, made 2026-12-17T03:07:30Z.
  assert.equal(new Date(ulidMs('01MA0ZG6KYT1C7S77HEC3YHSXC')).toISOString().slice(0, 19), '2026-12-17T03:07:30');
  assert.equal(ulidMs('not-a-ulid'), null);
});

test('a Codex thread reads as having the session its log gave, until the daemon gives one', () => {
  const a = agent({ id: '01MA0ZG6KYT1C7S77HEC3YHSXD' });
  assert.equal(needsSession(a), true);
  assert.equal(withFoundSession(a).session_id, null);
  sessionFound(a.id, 'from-log');
  assert.equal(needsSession(a), false);
  assert.equal(withFoundSession(a).session_id, 'from-log');
  assert.equal(withFoundSession({ ...a, session_id: 'from-daemon' }).session_id, 'from-daemon');
});

test('only Codex threads without an id are looked for', () => {
  assert.equal(needsSession(agent({ kind: 'claude' })), false);
  assert.equal(needsSession(agent({ session_id: 'x' })), false);
  assert.equal(needsSession(agent({ archived: true })), false);
  assert.equal(withFoundSession(agent({ kind: 'claude', id: '01MA0ZG6KYT1C7S77HEC3YHSXD' })).session_id, null);
});

test('a running thread known by its log is looked at again, and moves to the log found then', () => {
  const a = agent({ id: '01MA0ZG6KYT1C7S77HEC3YHSXE', alive: true });
  assert.equal(mayHaveMoved(a), false);
  sessionFound(a.id, 'slept');
  assert.equal(mayHaveMoved(withFoundSession(a)), true);
  assert.equal(mayHaveMoved({ ...withFoundSession(a), alive: false }), false);
  assert.equal(mayHaveMoved({ ...a, session_id: 'from-daemon' }), false);
  sessionFound(a.id, 'now');
  assert.equal(withFoundSession(a).session_id, 'now');
});
