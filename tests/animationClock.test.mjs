import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorLoops, offscreenStep, STATUS_LOOPS } from '../src/nebula/animationClock.ts';

const el = (...anims) => ({ getAnimations: (o) => (o?.subtree ? anims : anims.filter((a) => !a.pseudo)) });

test('a status loop that started late is pinned to phase 0 of the shared clock', () => {
  const pulse = { animationName: 'breathe', startTime: 1834.5 };
  const ring = { animationName: 'warm-breathe', startTime: 912, pseudo: '::after' };
  assert.equal(anchorLoops(el(pulse, ring)), 2);
  assert.equal(pulse.startTime, 0);
  // A ring drawn on the row's ::after is pinned with its row.
  assert.equal(ring.startTime, 0);
});

test('animations that are not status loops keep their own start', () => {
  const rise = { animationName: 'rise', startTime: 400 };
  const plate = { animationName: 'plate-hum', startTime: 77 };
  const spin = { animationName: 'status-spin', startTime: 52 };
  assert.equal(anchorLoops(el(rise, plate, spin)), 1);
  assert.equal(rise.startTime, 400);
  assert.equal(plate.startTime, 77);
  assert.equal(spin.startTime, 0);
});

test('a loop already on the clock is left alone, and an element without the API is skipped', () => {
  const spin = { animationName: 'status-spin', startTime: 0 };
  assert.equal(anchorLoops(el(spin)), 0);
  assert.equal(anchorLoops({}), 0);
});

test('only the named loops are pinned when a caller names its own', () => {
  const blink = { animationName: 'status-blink', startTime: 10 };
  const breathe = { animationName: 'breathe', startTime: 10 };
  assert.equal(anchorLoops(el(blink, breathe), new Set(['status-blink'])), 1);
  assert.equal(breathe.startTime, 10);
  assert.ok(STATUS_LOOPS.has('breathe') && STATUS_LOOPS.has('status-spin'));
});

test('a loop stops out of sight, starts again in view, and is forgotten once off the page', () => {
  assert.equal(offscreenStep({ isIntersecting: false, connected: true }), 'hide');
  assert.equal(offscreenStep({ isIntersecting: true, connected: true }), 'show');
  assert.equal(offscreenStep({ isIntersecting: false, connected: false }), 'forget');
  assert.equal(offscreenStep({ isIntersecting: true, connected: false }), 'forget');
});
