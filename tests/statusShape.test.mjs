import test from 'node:test';
import assert from 'node:assert/strict';
import { boardLook, dotAction, markedOnPlate, phaseLook, statusLook } from '../src/nebula/statusShape.ts';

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
