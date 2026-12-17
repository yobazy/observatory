import test from 'node:test';
import assert from 'node:assert/strict';
import { allLanded, notePrefsIn } from '../src/nebula/landed.ts';
import { settled } from '../src/nebula/followupRules.ts';

const pc = { name: 'pc', url: 'https://pc.example.ts.net:7420' };

test('a thread missing from the lists is gone only once every machine in Settings has sent its own', () => {
  const s = { loaded: true, prefs: { machineList: [pc] }, hubs: { pc: { loaded: true } } };
  assert.equal(allLanded(s), false, 'before the prefs say which machines there are');
  notePrefsIn();
  assert.equal(allLanded({ ...s, loaded: false }), false);
  assert.equal(allLanded({ ...s, hubs: {} }), false, 'not connected to yet');
  assert.equal(allLanded({ ...s, hubs: { pc: { loaded: false } } }), false, 'still connecting');
  assert.equal(allLanded(s), true);
});

test("the app's own flags on another machine's threads stay until that machine's list is in", () => {
  const prefs = { followUps: { here: 1, there: 1 }, autoFollowUps: { here: true, there: true } };
  const tasks = { here: { status: 'running', archived: false } };
  assert.deepEqual(settled(prefs, tasks, false), { followUps: { there: 1 }, autoFollowUps: { there: true } });
  assert.deepEqual(settled(prefs, tasks, true), { followUps: {}, autoFollowUps: {} });
});
