// The Mac's own start, with the store, the connection and the app's calls stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { CLOSE_LINE } from '../src/nebula/closeLine.ts';

const sent = (globalThis.__started = []);
const none = (...names) => names.map((n) => `export const ${n} = () => null;`).join('\n');
const STUBS = {
  './client': `${none('isAttached', 'readSettings', 'send', 'sendInput')}
    export const request = async (what, body) => (globalThis.__started.push({ what, ...body }), { Agent: 'a1' });`,
  './screen': none('pressKeys', 'sizeFor'),
  './typed': none('promptKeys', 'stopKeys'),
  './status': "export const defaultAgentName = () => 'agent-1';",
  './harnesses': 'export const defaultKind = () => null; export const enabledKinds = () => []; export const HARNESSES = [];',
  './store': `${none('flash', 'setState')} export const getState = () => ({ worktrees: {}, agents: {}, prefs: {}, machineOf: {} });`,
  './git': none('remoteOf'),
  './queuegate': 'export const BOOTING_MS = 0;',
  './worktrees': none('adoptWorktreeOf', 'preflightTrust'),
  './lineage': none('recordStart'),
  './limitMenu': none('beforeEnter', 'clearLimitMenu'),
  './care': 'export const withCareLine = (p) => p;',
  './threadCare': none('newThreadCareLine'),
};
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.endsWith('/actions.ts')) {
      if (STUBS[spec]) return { url: `data:text/javascript,${encodeURIComponent(STUBS[spec])}`, shortCircuit: true };
      if (spec.startsWith('./') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx);
    }
    return next(spec, ctx);
  },
});
const { createAgent } = await import('../src/nebula/actions.ts');

const prompt = async (opts) => {
  await createAgent({ worktree: 'w1', settings: {}, prompt: 'Fix the cart.', ...opts });
  return sent.at(-1).starting_prompt;
};
const preset = (over) => ({ name: 'Careful', kind: 'codex', custom_harness: null, prefix: 'Read first.', postfix: '', ...over });

test('a Codex thread started on the Mac is asked for its close verdict, on a pull request too', async () => {
  assert.equal(await prompt({ kind: 'codex' }), `Fix the cart.\n\n${CLOSE_LINE}`);
  assert.equal(await prompt({ kind: 'codex', pr: { project: 'p1', url: 'u', head: 'h' } }), `Fix the cart.\n\n${CLOSE_LINE}`);
  assert.equal(sent.at(-1).what, 'CreatePrAgent');
  assert.equal(await prompt({ kind: 'claude', preset: preset() }), `Read first.\n\nFix the cart.\n\n${CLOSE_LINE}`);
});

test("another agent, a lead and a thread with no prompt aren't", async () => {
  assert.equal(await prompt({ kind: 'claude' }), 'Fix the cart.');
  assert.equal(await prompt({ kind: 'codex', preset: preset({ name: 'Lead' }) }), 'Read first.\n\nFix the cart.');
  assert.equal(await prompt({ kind: 'codex', prompt: '' }), null);
});

test("a thread starts under its task's first words, still free to name itself", async () => {
  await prompt({ kind: 'claude' });
  assert.deepEqual([sent.at(-1).name, sent.at(-1).auto_title], ['Fix the cart', true]);
  await prompt({ kind: 'claude', name: 'Cart' });
  assert.deepEqual([sent.at(-1).name, sent.at(-1).auto_title], ['Cart', false]);
  for (const opts of [{ prompt: '' }, { preset: preset({ name: 'Lead' }) }]) {
    await prompt({ kind: 'claude', ...opts });
    assert.equal(sent.at(-1).name, 'agent-1');
  }
});
