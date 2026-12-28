// The desktop asks for the alerts of the machine the prefs name, once they're
// read, and notifies of each alert once however often it's launched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = (globalThis.__alerts = { asked: [], told: [], pc: [], here: [], kept: {} });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__alerts; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tauri-apps/api/core') return js('export const invoke = async (_, { hub }) => (w.asked.push(hub), hub ? w.pc : w.here);');
    if (spec === './notify') return js('export const notify = async (title, line) => void w.told.push(line);');
    if (spec === './quiet') return js('export const isQuietNow = () => false;');
    if (spec === './metricsDesktop') return js('export const metricsOn = (p) => p.keepMetrics !== false; export const metricsHub = (p) => p.hub ?? null;');
    if (spec === './store') return js('export const getState = () => ({ prefs: w.prefs ?? {} });');
    if (spec === 'react') return js('export const useEffect = () => {}; export const useMemo = (f) => f(); export const useSyncExternalStore = () => {};');
    return next(/^\.{1,2}\/.*[^s]$|^\.{1,2}\/[^.]+$/.test(spec) && !/\.(ts|mjs)$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
globalThis.localStorage = { getItem: (k) => w.kept[k] ?? null, setItem: (k, v) => void (w.kept[k] = v), removeItem() {} };
const { lookNow } = await import('../src/nebula/errorAlertsLoad.ts');
const { notePrefsIn } = await import('../src/nebula/landed.ts');
const alert = (id, count) => ({ id, app: 'desktop', name: 'js', kind: null, count, usual: 3, fresh: false, version: null, screens: [], at: 0 });
const settle = () => new Promise((r) => setTimeout(r, 5));

test('it waits for the prefs, asks the machine they name, and tells of each once', async () => {
  w.here = [alert('here', 11)];
  w.pc = [alert('pc', 41)];
  lookNow();
  await settle();
  assert.deepEqual(w.asked, []);
  notePrefsIn();
  w.prefs = { hub: { url: 'https://pc' } };
  await settle();
  assert.deepEqual(w.asked, ['https://pc']);
  assert.equal(w.told.length, 1);

  // Gone from one answer and back in the next, it isn't news.
  w.pc = [];
  lookNow();
  await settle();
  w.pc = [alert('pc', 41)];
  lookNow();
  await settle();
  assert.equal(w.told.length, 1);

  w.prefs = { keepMetrics: false };
  lookNow();
  await settle();
  assert.equal(w.asked.length, 3);
  assert.equal(w.told.length, 1);
});
