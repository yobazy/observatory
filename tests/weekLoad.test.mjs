// Your week's switches show what the machine they're kept on has: a save that
// failed isn't shown, nor another machine's settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = (globalThis.__week = { prefs: {}, asked: [], down: false, at: {} });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__week; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tauri-apps/api/core')
      return js(`export const invoke = async (_, { body, hub }) => {
        w.asked.push([hub, body?.do ?? null]);
        if (w.down) throw new Error('down');
        if (body?.do === 'set') w.at[hub] = body.settings;
        return { lines: [], reviews: [], settings: w.at[hub] };
      };`);
    if (spec === './metricsDesktop') return js('export const metricsOn = () => true; export const metricsHub = (p) => p.hub ?? null;');
    if (spec === './store') return js('export const getState = () => ({ prefs: w.prefs }); export const useAppState = getState;');
    if (spec === 'react') return js('export const useEffect = () => {}; export const useSyncExternalStore = (_, get) => get();');
    return next(/^\.{1,2}\/[^.]+$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
const { readWeekAgain, useWeek, weekDo } = await import('../src/nebula/weekLoad.ts');
const { notePrefsIn } = await import('../src/nebula/landed.ts');
const settle = () => new Promise((r) => setTimeout(r, 5));
const on = { on: true, talk: true, projects: ['/r/a'] };
const off = { on: false, talk: false, projects: [] };

test('a save that failed is put back, and another machine has its own', async () => {
  notePrefsIn();
  w.prefs = { hub: { url: 'https://pc' } };
  w.at = { 'https://pc': on, 'https://mac': off };
  readWeekAgain();
  await settle();
  assert.deepEqual(useWeek().week.settings, on);

  w.down = true;
  const save = weekDo({ do: 'set', settings: off });
  assert.deepEqual(useWeek().week.settings, off);
  await assert.rejects(save, /down/);
  await settle();
  assert.deepEqual(useWeek().week.settings, on);

  // Nor two of them, with a read begun meanwhile.
  const saves = [weekDo({ do: 'set', settings: { ...on, talk: false } }), weekDo({ do: 'set', settings: off })];
  readWeekAgain();
  await Promise.all(saves.map((s) => assert.rejects(s, /down/)));
  await settle();
  assert.deepEqual(useWeek().week.settings, on);
  w.down = false;

  // Kept elsewhere now: nothing of the old one's shows or is saved there.
  w.prefs = { hub: { url: 'https://mac' } };
  assert.equal(useWeek().week, null);
  await assert.rejects(weekDo({ do: 'set', settings: on }), /another machine/);
  await settle();
  assert.deepEqual(w.at['https://mac'], off);
  assert.deepEqual(useWeek().week.settings, off);
});
