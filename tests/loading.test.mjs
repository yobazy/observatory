import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPhase, nextPhaseAt } from '../src/nebula/loading.ts';

test('a load shows nothing for its first 120ms, then its skeleton', () => {
  assert.equal(loadPhase(1000, 1000, null), 'blank');
  assert.equal(nextPhaseAt(1000, 1000, null), 1120);
  assert.equal(loadPhase(1000, 1119, null), 'blank');
  assert.equal(loadPhase(1000, 1120, null), 'skeleton');
  assert.equal(loadPhase(1000, 1100, 1100), 'content');
});

test('a load done within 300ms goes from its skeleton straight to the content, no spinner', () => {
  assert.equal(loadPhase(1000, 1200, null), 'skeleton');
  assert.equal(loadPhase(1000, 1299, null), 'skeleton');
  assert.equal(loadPhase(1000, 1250, 1250), 'content');
  assert.equal(nextPhaseAt(1000, 1250, 1250), null);
});

test('a load still going at 300ms shows the spinner', () => {
  assert.equal(nextPhaseAt(1000, 1200, null), 1300);
  assert.equal(loadPhase(1000, 1300, null), 'spinner');
  assert.equal(loadPhase(1000, 5000, null), 'spinner');
  assert.equal(nextPhaseAt(1000, 1300, null), null);
});

test('a spinner once shown stays 300ms, even when the load ends just after it came', () => {
  assert.equal(loadPhase(1000, 1350, 1350), 'spinner');
  assert.equal(nextPhaseAt(1000, 1350, 1350), 1600);
  assert.equal(loadPhase(1000, 1599, 1350), 'spinner');
  assert.equal(loadPhase(1000, 1600, 1350), 'content');
});

test('a long load shows the content as soon as it ends', () => {
  assert.equal(loadPhase(1000, 3000, 3000), 'content');
  assert.equal(nextPhaseAt(1000, 3000, 3000), null);
});
