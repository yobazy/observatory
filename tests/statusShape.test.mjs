import test from 'node:test';
import assert from 'node:assert/strict';
import { boardLook, dotAction, markedOnPlate, phaseLook, stateWord, statusLook } from '../src/nebula/statusShape.ts';

const t = (status, unseen = false) => ({ status, unseen });

test('each thread status has its own shape, in its own color', () => {
  assert.deepEqual(statusLook(t('running')), { shape: 'spinner', tone: 'running' });
  assert.deepEqual(statusLook(t('needs_feedback')), { shape: 'question', tone: 'waiting' });
  assert.deepEqual(statusLook(t('terminated')), { shape: 'error', tone: 'error' });
  assert.deepEqual(statusLook(t('finished', true)), { shape: 'done', tone: 'done' });
  assert.deepEqual(statusLook(t('finished')), { shape: 'idle', tone: 'idle' });
  assert.deepEqual(statusLook(t('fresh')), { shape: 'idle', tone: 'idle' });
  assert.deepEqual(statusLook(t('disconnected')), { shape: 'offline', tone: 'faint' });
});

test('the shapes of running, waiting, failed, unread and idle all differ, so they read without color or motion', () => {
  const shapes = ['running', 'needs_feedback', 'terminated', 'finished'].map((s) => statusLook(t(s, s === 'finished')).shape);
  shapes.push(statusLook(t('fresh')).shape);
  assert.equal(new Set(shapes).size, 5);
});

test('a finished turn that ended with an error reads as gone wrong, read or not', () => {
  assert.deepEqual(statusLook(t('finished', true), 'error'), { shape: 'error', tone: 'error' });
  assert.deepEqual(statusLook(t('finished'), 'error'), { shape: 'error', tone: 'error' });
  // Other reasons keep the status's own shape.
  assert.deepEqual(statusLook(t('needs_feedback'), 'permission'), { shape: 'question', tone: 'waiting' });
});

test('a dispatched task without a thread shows its phase', () => {
  assert.equal(phaseLook('working').shape, 'spinner');
  assert.equal(phaseLook('waiting').shape, 'question');
  assert.equal(phaseLook('plan').shape, 'question');
  assert.equal(phaseLook('blocked').shape, 'error');
  assert.equal(phaseLook('failed').shape, 'error');
  assert.equal(phaseLook('finished').shape, 'done');
  assert.deepEqual(phaseLook('pending'), { shape: 'idle', tone: 'idle' });
  assert.deepEqual(phaseLook('cancelled'), { shape: 'idle', tone: 'faint' });
});

test('the board section says what the phase alone does not, then the live thread speaks for itself', () => {
  assert.deepEqual(boardLook('finished', 'done', false, t('finished', true)), { shape: 'idle', tone: 'faint' });
  assert.deepEqual(boardLook('finished', 'review', false, t('finished')), { shape: 'done', tone: 'done' });
  assert.equal(boardLook('working', 'needs', true, t('running')).shape, 'question');
  assert.equal(boardLook('plan', 'needs', false, null).shape, 'question');
  assert.equal(boardLook('working', 'running', false, t('needs_feedback')).shape, 'question');
  assert.equal(boardLook('working', 'running', false, t('finished'), 'error').shape, 'error');
  assert.equal(boardLook('launching', 'next', false, null).shape, 'idle');
});

test('a plate shows a mark only for the shapes its sand cannot', () => {
  assert.deepEqual(
    ['spinner', 'question', 'error', 'offline', 'done', 'idle'].filter(markedOnPlate),
    ['spinner', 'question', 'error', 'offline'],
  );
});

test('the dot offers what the status asks: answer a waiting thread, mark an unread turn seen', () => {
  const a = (status, unseen = false, archived = false) => ({ status, unseen, archived });
  assert.equal(dotAction(a('needs_feedback')), 'answer');
  assert.equal(dotAction(a('needs_feedback', true)), 'answer');
  assert.equal(dotAction(a('finished', true)), 'seen');
  // Nothing to do: read already, working, idle, failed, or archived.
  assert.equal(dotAction(a('finished')), null);
  assert.equal(dotAction(a('running', true)), null);
  assert.equal(dotAction(a('fresh')), null);
  assert.equal(dotAction(a('terminated', true)), null);
  assert.equal(dotAction(a('finished', true, true)), null);
  assert.equal(dotAction(a('needs_feedback', false, true)), null);
});

test('an idle thread with no decision open offers Done; a waiting one, Answer', () => {
  const a = (status, unseen = false, archived = false) => ({ status, unseen, archived });
  assert.equal(dotAction(a('finished'), { asks: false }), 'done');
  assert.equal(dotAction(a('needs_feedback'), { asks: false }), 'answer');
  // Its latest reply asks you something: answer it, never Done.
  assert.equal(dotAction(a('finished'), { asks: true }), 'answer');
  // Not read yet: nothing, rather than Done on a thread that may be asking.
  assert.equal(dotAction(a('finished'), { asks: null }), null);
  assert.equal(dotAction(a('finished')), null);
  // Working, failed, cut off, new, with a reply queued or archived: never Done.
  assert.equal(dotAction(a('running'), { asks: false }), null);
  assert.equal(dotAction(a('terminated'), { asks: false }), null);
  assert.equal(dotAction(a('disconnected'), { asks: false }), null);
  assert.equal(dotAction(a('fresh'), { asks: false }), null);
  assert.equal(dotAction(a('finished'), { asks: false, queued: true }), null);
  assert.equal(dotAction(a('finished', false, true), { asks: false }), null);
  // A turn you haven't read is read first.
  assert.equal(dotAction(a('finished', true), { asks: false }), 'seen');
});

const w = (status, extras, archived = false) => stateWord({ status, archived }, extras).text;

test('a thread working, waiting on you or stopped with an error says so in a word', () => {
  assert.equal(w('running'), 'Working');
  assert.equal(w('needs_feedback'), 'Needs you');
  assert.equal(w('terminated'), 'Failed');
  // A turn that ended with an error failed, even though its status is finished.
  assert.equal(w('finished', { reason: 'error' }), 'Failed');
  // An open PR doesn't hide that it's working or waiting.
  assert.equal(w('running', { pr: 'open' }), 'Working');
  assert.equal(w('needs_feedback', { pr: 'open', safe: true }), 'Needs you');
  // Other reasons keep the status's word.
  assert.equal(w('needs_feedback', { reason: 'permission' }), 'Needs you');
  assert.equal(w('running', { reason: 'quiet' }), 'Working');
});

test('a thread at rest is ready for review with an open PR or a safe-to-close verdict, else done', () => {
  assert.equal(w('finished'), 'Done');
  assert.equal(w('finished', { pr: 'open' }), 'Ready for review');
  assert.equal(w('finished', { pr: 'draft' }), 'Ready for review');
  assert.equal(w('finished', { safe: true }), 'Ready for review');
  assert.equal(w('finished', { pr: 'merged' }), 'Done');
  assert.equal(w('finished', { pr: 'closed' }), 'Done');
  assert.equal(w('finished', { pr: null, safe: false }), 'Done');
});

test('a thread not started, offline or archived reads as such, and each word has its kind', () => {
  assert.deepEqual(stateWord({ status: 'fresh', archived: false }), { kind: 'new', text: 'New' });
  assert.deepEqual(stateWord({ status: 'disconnected', archived: false }), { kind: 'offline', text: 'Offline' });
  assert.deepEqual(stateWord({ status: 'running', archived: true }), { kind: 'done', text: 'Done' });
  assert.deepEqual(stateWord({ status: 'finished', archived: true }, { pr: 'open' }), { kind: 'done', text: 'Done' });
  assert.deepEqual(stateWord({ status: 'needs_feedback', archived: false }), { kind: 'needs', text: 'Needs you' });
  assert.deepEqual(stateWord({ status: 'running', archived: false }), { kind: 'working', text: 'Working' });
  assert.deepEqual(stateWord({ status: 'finished', archived: false }, { safe: true }), { kind: 'review', text: 'Ready for review' });
  assert.deepEqual(stateWord({ status: 'terminated', archived: false }), { kind: 'failed', text: 'Failed' });
});
