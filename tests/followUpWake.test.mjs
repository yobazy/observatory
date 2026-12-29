// Sending to a sleeping thread wakes it, whatever this app thinks is attached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const app = (globalThis.__wake = { attached: false, alive: false, sent: [], typed: [] });
const none = (...names) => names.map((n) => `export const ${n} = () => null;`).join('\n');
const STUBS = {
  './client': `const app = globalThis.__wake;
    ${none('readSettings', 'request')}
    export const isAttached = () => app.attached;
    export const send = async (what) => { app.sent.push(what); if (what === 'Attach') app.alive = true; };
    export const sendInput = async (_, data) => void app.typed.push(data);`,
  './screen': `${none('pressKeys')} export const sizeFor = () => ({ cols: 80, rows: 24 });`,
  './typed': `${none('stopKeys')} export const promptKeys = (_, text) => text;`,
  './status': none('defaultAgentName'),
  './harnesses': `${none('defaultKind', 'enabledKinds')} export const HARNESSES = [];`,
  './store': `${none('flash', 'setState')} export const getState = () => ({ agents: { a1: { id: 'a1', kind: 'codex', alive: globalThis.__wake.alive } }, worktrees: {}, prefs: {}, machineOf: {} });`,
  './git': none('remoteOf'),
  './queuegate': 'export const BOOTING_MS = 0;',
  './worktrees': none('adoptWorktreeOf', 'preflightTrust'),
  './lineage': none('recordStart'),
  './limitMenu': none('beforeEnter', 'clearLimitMenu'),
  './care': none('withCareLine'),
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
const { followUp } = await import('../src/nebula/actions.ts');

/** Run `work` with the waits passing at once, the clock moving by each. */
async function atOnce(work) {
  const real = { setTimeout: globalThis.setTimeout, now: Date.now };
  let now = 1_000_000;
  Date.now = () => now;
  globalThis.setTimeout = (f, ms) => (real.setTimeout(() => ((now += ms), f()), 0), 0);
  try {
    await work();
  } finally {
    globalThis.setTimeout = real.setTimeout;
    Date.now = real.now;
  }
}

test('a thread opened while archived, then restored, is woken by a send though its pane counts as attached', async () => {
  Object.assign(app, { attached: true, alive: false, sent: [], typed: [] });
  await atOnce(() => followUp({ id: 'a1', name: 'Flip', kind: 'codex', alive: false }, 'carry on'));
  assert.deepEqual(app.sent, ['Attach', 'Detach']);
  assert.deepEqual(app.typed, ['carry on', '\r']);
});

test("one its open pane has already woken isn't attached twice", async () => {
  Object.assign(app, { attached: true, alive: true, sent: [], typed: [] });
  await atOnce(() => followUp({ id: 'a1', name: 'Flip', kind: 'codex', alive: false }, 'carry on'));
  assert.deepEqual(app.sent, []);
  assert.deepEqual(app.typed, ['carry on', '\r']);
});
