import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { getState, setState } = await import('../src/nebula/store.ts');
const { held, promptAnswered } = await import('../src/nebula/holds.ts');
const { pickLive, shown } = await import('../src/nebula/programStatus.ts');

const T = 1_000_000;
const waiting = { id: 'a1', name: 'Fix', status: 'needs_feedback', status_changed_at: T, alive: true, archived: false };

test("a prompt answered from the Inbox (a digit, no Enter) stays answered: the CLI's old report can't flip it back to waiting", () => {
  const asked = { state: 'blocked', kind: 'permission', msg: 'Allow Bash?', at: T + 500, source: 'hook' };
  setState({ agents: { a1: waiting }, live: { a1: { hook: asked } }, overrides: {} });
  // Kept, the old report would take over the answered thread as waiting again, with a notification.
  const kept = shown({ ...waiting, status: 'running' }, asked, T + 5_000);
  assert.equal(kept.takeover, true);
  assert.equal(kept.status, 'needs_feedback');

  promptAnswered(getState().agents.a1);
  const s = getState();
  assert.equal(s.agents.a1.status, 'running');
  assert.equal(s.live.a1, undefined);
  assert.equal(s.overrides.a1, undefined);
  // What settle() would show now: running, nothing to take over with.
  const view = shown(s.agents.a1, pickLive(s.live.a1?.hook, s.live.a1?.osc), T + 5_000);
  assert.equal(view.takeover, false);
  assert.equal(view.status, 'running');
  // The daemon's row, unchanged until nebula hears the answer, is held as working.
  assert.equal(held({ ...waiting }).status, 'running');
  // Once nebula has news of its own, it goes by that.
  assert.equal(held({ ...waiting, status_changed_at: T + 9_000 }).status, 'needs_feedback');
  setState({ agents: {}, live: {} });
});
