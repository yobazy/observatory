import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { getState, setState } = await import('../src/nebula/store.ts');
const { statusLabel, statusReason } = await import('../src/nebula/status.ts');

const agent = (status) => ({ id: 'a1', name: 'Build', status, status_changed_at: 1, alive: true, archived: false });

test('"Quiet 30m+" is a label on a thread that is still working, never a finished one', () => {
  const a = agent('running');
  setState({ agents: { a1: a }, quiet: { a1: 2 } });
  assert.equal(statusLabel(getState().agents.a1), 'Quiet 30m+');
  assert.equal(statusReason(getState().agents.a1), 'quiet');
  // The status everything else reads (queue, leads, Dispatch) stays running.
  assert.equal(getState().agents.a1.status, 'running');
  assert.equal(getState().overrides.a1, undefined);
  // Once the thread isn't running, the mark says nothing.
  setState({ agents: { a1: agent('finished') } });
  assert.equal(statusLabel(getState().agents.a1), 'Done');
  setState({ agents: {}, quiet: {} });
});
