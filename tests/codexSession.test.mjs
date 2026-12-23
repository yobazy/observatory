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

test("a Claude Code id nebula took from a `claude -p` the thread ran gives way to its own log's", () => {
  // The moment of 2026-12-23: nebula had the nested Claude's id.
  const claudes = 'eebfe442-2d16-4432-adea-78f50b56a1e7';
  const own = '01a29605-b058-7e82-9025-83c3c80b015b';
  const a = agent({ id: '01MAB02DKWYE5RXK8WJ9S00777', session_id: claudes, alive: true });
  const row = withFoundSession(a);
  assert.equal(row.session_id, null);
  assert.equal(needsSession(row), true);
  sessionFound(a.id, own);
  assert.equal(withFoundSession(a).session_id, own);
  assert.equal(mayHaveMoved(withFoundSession(a)), true);
  // One of Codex's nebula gives still wins, and a Claude thread keeps its own.
  const next = '01a2a087-cc9c-71c3-aee9-e8cfce6f6d43';
  assert.equal(withFoundSession({ ...a, session_id: next }).session_id, next);
  assert.equal(withFoundSession({ ...a, kind: 'claude' }).session_id, claudes);
});
