import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, syncActions, syncLine, syncMark } from '../src/nebula/mainSync.ts';

const NOW = 1_797_156_000_000;
const MIN = 60_000;
const status = (last, more = {}) => ({ repo: '/r', mode: 'default', enabled: true, last, ...more });
const synced = { branch: 'main', state: 'current', code: null, reason: null, behind: 0, ahead: 0, triedAt: NOW - 4 * MIN, syncedAt: NOW - 4 * MIN };
const dirty = {
  branch: 'main',
  state: 'skipped',
  code: 'dirty',
  reason: 'main has uncommitted changes to 1 file in /r.',
  behind: 1,
  ahead: 0,
  triedAt: NOW - MIN,
  syncedAt: NOW - 2 * 60 * MIN,
};

test('a project that synced says when on hover and shows no mark', () => {
  assert.equal(syncLine(status(synced), NOW), 'main synced 4 min ago');
  assert.equal(syncMark(status(synced)), null);
  assert.deepEqual(syncActions(status(synced)), { syncNow: false, stop: false, resume: false, moveCommits: false });
});

test('a skipped project gets ↓N with why, and Sync now and Stop syncing in its menu', () => {
  assert.equal(syncLine(status(dirty), NOW), 'main not synced, last synced 2 h ago: main has uncommitted changes to 1 file in /r.');
  assert.deepEqual(syncMark(status(dirty)), {
    text: '↓1',
    title: 'main is 1 commit behind origin: main has uncommitted changes to 1 file in /r.\nRight-click for Sync now.',
  });
  assert.deepEqual(syncActions(status(dirty)), { syncNow: true, stop: true, resume: false, moveCommits: false });
});

test('the mark stops at 99+, and the exact number is on hover', () => {
  assert.equal(syncMark(status({ ...dirty, behind: 99 })).text, '↓99');
  const far = status({ ...dirty, behind: 5884 });
  assert.equal(syncMark(far).text, '↓99+');
  assert.match(syncMark(far).title, /^main is 5884 commits behind origin: /);
  assert.match(syncLine(far, NOW), /^main not synced, 5884 commits behind origin, last synced 2 h ago: /);
});

test('only a diverged main offers to move its commits, and a project that is off offers to resume', () => {
  const diverged = { ...dirty, code: 'diverged', behind: 3, ahead: 2, reason: 'main has 2 commits origin doesn\'t, and origin has 3 new commits.' };
  assert.equal(syncMark(status(diverged)).text, '↓3');
  assert.equal(syncActions(status(diverged)).moveCommits, true);
  const off = status(diverged, { mode: 'off', enabled: false });
  assert.deepEqual(syncActions(off), { syncNow: true, stop: false, resume: true, moveCommits: true });
  assert.match(syncLine(off, NOW), /\(not kept up to date\)$/);
});

test('no origin says nothing, and a failed fetch is said on hover without a mark', () => {
  const local = { ...dirty, code: 'no-origin', reason: 'It has no origin remote.', behind: 0, syncedAt: null };
  assert.equal(syncLine(status(local), NOW), null);
  assert.equal(syncMark(status(local)), null);
  assert.equal(syncActions(status(local)).syncNow, false);
  const offline = { ...dirty, code: 'fetch', reason: "Couldn't fetch origin: Could not resolve host: github.com", behind: 0 };
  assert.equal(syncMark(status(offline)), null);
  assert.equal(syncLine(status(offline), NOW), "main not synced, last synced 2 h ago: Couldn't fetch origin: Could not resolve host: github.com");
  // A shallow clone knows no count: a bare ↓.
  assert.equal(syncMark(status({ ...dirty, code: 'shallow', behind: 0 })).text, '↓');
});

test('ages read in words', () => {
  assert.equal(ago(NOW - 20_000, NOW), 'just now');
  assert.equal(ago(NOW - 90 * MIN, NOW), '2 h ago');
  assert.equal(ago(NOW - 26 * 60 * MIN, NOW), '1 day ago');
  assert.equal(syncLine(null, NOW), null);
});
