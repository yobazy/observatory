// A thread on a machine that's out of reach: opening it, or coming back to its
// window, marks it seen, and that failing isn't an error in the app; a click
// that fails says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const AWAY = "linux is unreachable, so this can't reach it. Retry once it's back.";
const w = (globalThis.__away = { sent: [], said: [], send: async () => {} });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__away; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './client') return js('export const send = (v, b) => (w.sent.push([v, b]), w.send());');
    if (spec === './store') return js('export const flash = (t) => void w.said.push(t);');
    return next(spec, ctx);
  },
});
const { markSeen } = await import('../src/nebula/markSeen.ts');
const { attempt } = await import('../src/nebula/attempt.ts');

/** What `fn` leaves uncaught, as the app's error count hears it. */
async function uncaught(fn) {
  const got = [];
  const hear = (e) => got.push(e);
  process.on('unhandledRejection', hear);
  await fn();
  await new Promise((r) => setTimeout(r, 20));
  process.off('unhandledRejection', hear);
  return got;
}

test('marking a thread seen while its machine is away leaves nothing uncaught', async () => {
  w.send = () => Promise.reject(AWAY);
  assert.deepEqual(await uncaught(() => markSeen('a1')), []);
  assert.deepEqual(w.sent, [['MarkAgentSeen', { id: 'a1' }]]);
  assert.deepEqual(w.said, []);
});

test('a click that fails says why, once', async () => {
  assert.deepEqual(await uncaught(() => attempt(Promise.reject(AWAY))), []);
  await attempt(Promise.reject(new Error('No room.')));
  await attempt(Promise.resolve('done'));
  assert.deepEqual(w.said, [AWAY, 'No room.']);
});
