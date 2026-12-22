import test from 'node:test';
import assert from 'node:assert/strict';
import { keysOf, prefsWrite } from '../src/nebula/prefsWrite.ts';

/** What settings.rs does with a write. */
const landed = (file, w) => {
  const out = { ...file };
  for (const k of w.removed) delete out[k];
  return { ...out, ...w.prefs };
};

test("a save here keeps what the phone changed since the window read the file", () => {
  const here = { mode: 'dark', quietFrom: '22:00', careDefault: 'high' };
  // The phone moves quiet hours, clears the care default and sets a name.
  const file = { mode: 'dark', quietFrom: '23:30', machineName: 'pc' };
  const w = prefsWrite(here, { ...here, mode: 'light' });
  assert.deepEqual(w, { prefs: { mode: 'light' }, removed: [] });
  assert.deepEqual(landed(file, w), { mode: 'light', quietFrom: '23:30', machineName: 'pc' });
});

test('a key set to undefined or left out is removed, and one that was never there is not named', () => {
  assert.deepEqual(prefsWrite({ a: 1, b: 2, c: 3 }, { a: undefined, c: 3, d: undefined }), { prefs: {}, removed: ['a', 'b'] });
});

test('a record rebuilt with the same contents is not a change', () => {
  assert.deepEqual(prefsWrite({ tags: { x: ['a'] }, order: ['r1', 'r2'] }, { tags: { x: ['a'] }, order: ['r2', 'r1'] }), { prefs: { order: ['r2', 'r1'] }, removed: [] });
});

test("a key whose write failed goes with the next save, set or cleared", () => {
  const unsaved = new Set(['mode', 'look']);
  const w = prefsWrite({ mode: 'light', size: 12 }, { mode: 'light', size: 13 }, unsaved);
  assert.deepEqual(w, { prefs: { mode: 'light', size: 13 }, removed: [] });
  assert.deepEqual(prefsWrite({ mode: 'light' }, { mode: undefined }, unsaved).removed, ['mode']);
});

test('before the file has been read every key goes, a cleared one named', () => {
  const w = prefsWrite(null, { mode: 'light', look: undefined });
  assert.deepEqual(w, { prefs: { mode: 'light' }, removed: ['look'] });
  assert.deepEqual(keysOf(w), ['mode', 'look']);
});

test('a save that failed is said once, with why, and not again for the failures right behind it', async () => {
  const { saveFailedNotice } = await import('../src/nebula/prefsWrite.ts');
  assert.equal(saveFailedNotice(new Error('No space left on device.'), -Infinity, 50_000), "Couldn't save that setting: No space left on device. Change it again to retry.");
  assert.equal(saveFailedNotice('the server is not answering', 50_000, 59_999), null);
  assert.equal(saveFailedNotice('the server is not answering', 50_000, 60_000), "Couldn't save that setting: the server is not answering. Change it again to retry.");
  assert.equal(saveFailedNotice('', -Infinity, 0), "Couldn't save that setting. Change it again to retry.");
});
