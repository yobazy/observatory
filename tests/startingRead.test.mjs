import test from 'node:test';
import assert from 'node:assert/strict';
import { LOG_MS, noteBegun, waitsForLog } from '../src/nebula/startingRead.ts';

const agent = (more = {}) => ({ id: 'a', kind: 'claude', session_id: null, alive: true, archived: false, status: 'running', ...more });

test('a thread just started with words waits for its log, not on its terminal', () => {
  assert.equal(waitsForLog(agent(), 1000), null, 'not one started elsewhere');
  noteBegun('a', 'hello', 1000);
  assert.equal(waitsForLog(agent(), 1500), 'hello');
  assert.equal(waitsForLog(agent({ session_id: 's' }), 1500), null, 'its log has begun');
});

test('the terminal shows once it has something to say, or no log comes', () => {
  noteBegun('a', 'hello', 1000);
  assert.equal(waitsForLog(agent({ status: 'needs_feedback' }), 1500), null);
  assert.equal(waitsForLog(agent({ alive: false }), 1500), null);
  assert.equal(waitsForLog(agent({ kind: 'cursor' }), 1500), null);
  assert.equal(waitsForLog(agent(), 1000 + LOG_MS), null);
});
