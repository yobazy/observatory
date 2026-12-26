// Plan limits stay fresh while a task waits for a plan and nothing else asks:
// a hidden window's own polling is off, so only checkProviders() reads here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = (globalThis.__limits = { invoke: null });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tauri-apps/api/core') return js('export const invoke = (cmd, args) => globalThis.__limits.invoke(cmd, args);');
    if (spec === './client') return js('export const isPreview = () => false; export const readSettings = async () => ({ codex_enabled: true });');
    return next(/^\.\/[^.]+$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
const { checkProviders, conditions } = await import('../src/nebula/dispatchConditions.ts');
const { providerPick } = await import('../src/nebula/dispatchPolicy.ts');

const MIN = 60_000;
const settle = () => new Promise((r) => setImmediate(r));

test('a task waiting for hours always has a fresh reading, with the other provider signed in or out', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_800_000_000_000 });
  const week = { usedPercent: 20, windowMinutes: 10_080, resetsAt: null };
  let readAt = 0;
  let reads = 0;
  let signedOut = false;
  // As the server does it: a cached answer unless asked to refresh, and then
  // at most one read per five minutes.
  w.invoke = async (cmd, { refresh }) => {
    assert.equal(cmd, 'plan_limits');
    if (!readAt || (refresh && Date.now() - readAt >= 5 * MIN)) {
      readAt = Date.now();
      reads++;
    }
    const claude = signedOut
      ? { provider: 'claude', status: 'error', updatedAt: 0, session: null, weekly: null }
      : { provider: 'claude', status: 'ok', updatedAt: readAt, session: null, weekly: week };
    return { providers: [claude, { provider: 'codex', status: 'ok', updatedAt: readAt, session: null, weekly: week }] };
  };
  for (signedOut of [false, true]) {
    reads = 0;
    for (let minute = 1; minute <= 180; minute++) {
      t.mock.timers.tick(MIN);
      checkProviders();
      await settle();
      assert.equal(providerPick({ provider: 'codex' }, conditions(), Date.now()).kind, 'codex', `minute ${minute}, Claude signed ${signedOut ? 'out' : 'in'}`);
    }
    assert.ok(reads > 1 && reads <= 37, `${reads} reads in three hours`);
  }
});
