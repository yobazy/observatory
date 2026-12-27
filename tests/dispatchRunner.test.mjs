// Dispatch's runner choosing an agent at launch: the real runner and store,
// with the machine's answers played (support/leadApp.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './support/leadApp.mjs';

const plan = (provider, usedPercent) => ({ provider, status: 'ok', updatedAt: Date.now(), session: null, weekly: { usedPercent, windowMinutes: 10_080, resetsAt: null } });

/** The app with Dispatch running, both plans read and Codex on while `on.codex`. */
async function app() {
  const on = { codex: true, asked: 0 };
  let made = 0;
  const c = await start({
    dispatch: true,
    machine: (cmd) => {
      if (cmd === 'plan_limits') return { providers: [plan('claude', 40), plan('codex', 41)] };
      if (cmd !== 'read_settings') return undefined;
      on.asked++;
      return { codex_enabled: on.codex };
    },
    daemon: (what) => (what === 'CreateWorktree' ? { Worktree: `w${10 + made++}` } : what === 'CreateAgent' ? { Agent: `t${made++}` } : null),
  });
  const queue = (text, policy) => {
    const b = c.m.queueNewTask({ text, projectId: 'p' }, c.m.allCards());
    c.m.updateTask(b.id, b.tasks[0].id, { policy });
    return () => c.m.allBatches().find((x) => x.id === b.id).tasks[0];
  };
  return { c, on, queue };
}

test('tasks started together from one reading are shared between two close plans', async () => {
  const { c, queue } = await app();
  const tasks = ['Fix the cart', 'Speed up search', 'Tidy the footer'].map((text) => queue(text, { provider: 'either', reserve: 10 }));
  for (let i = 0; i < 4; i++) await c.later(5_000);
  assert.deepEqual(tasks.map((t) => t().routedKind), ['claude', 'codex', 'claude']);
});

test('an agent turned off after the queue looked is caught at launch, and the task waits', async () => {
  const { c, on, queue } = await app();
  const task = queue('Fix the cart', { provider: 'codex', startAt: Date.now() + 20_000 });
  for (let i = 0; i < 2; i++) await c.later(5_000);
  on.codex = false;
  const before = on.asked;
  await c.later(15_000);
  assert.ok(on.asked > before, 'the settings were read again to launch it');
  assert.deepEqual([task().state, task().routedKind], ['pending', undefined]);
  assert.equal(c.asked('CreateWorktree').length, 0);
  on.codex = true;
  for (let i = 0; i < 15; i++) await c.later(5_000);
  assert.equal(task().routedKind, 'codex');
  assert.equal(c.asked('CreateWorktree').length, 1);
});
