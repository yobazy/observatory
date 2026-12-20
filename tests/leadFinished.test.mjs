import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedNews } from '../src/nebula/leadFinished.ts';
import { shown } from '../src/nebula/programStatus.ts';

const T = 1_000_000;

test('a Codex thread whose last terminal report went stale shows finished mid-turn, and the lead is not told', () => {
  // nebula hears nothing from Codex and says running since T. The app read
  // "idle" off its terminal at the start and missed the "working" after it:
  // two minutes on, the old report takes over. As agent-1 on 2026-12-17,
  // "finished" at 03:31:11 in a turn that ran from 03:30:30 to 03:34:41.
  const view = shown({ status: 'running', status_changed_at: T, alive: true }, { state: 'idle', at: T + 1_000, source: 'osc' }, T + 121_000);
  assert.equal(view.status, 'finished');
  assert.equal(finishedNews({ number: 1, open: true }, undefined), 'wait');
  // Its turn over, it's told, once: the same reading coming back isn't news.
  assert.equal(finishedNews({ number: 1, open: false }, undefined), 'tell');
  assert.equal(finishedNews({ number: 1, open: false }, 1), 'drop');
  assert.equal(finishedNews({ number: 2, open: false }, 1), 'tell');
});

test("a thread whose log doesn't say when a turn ends is taken at its word", () => {
  assert.equal(finishedNews(null, 1), 'tell');
  assert.equal(finishedNews({ number: 1 }, 1), 'tell');
});
