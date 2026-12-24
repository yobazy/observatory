import test from 'node:test';
import assert from 'node:assert/strict';
import { alertLine, alertTitle, fixTask, readAlerts } from '../src/nebula/errorAlerts.ts';

const a = { id: 'x', app: 'desktop', name: 'js', kind: 'uncaught', count: 41, usual: 3, fresh: false, version: '0.28.0', screens: [{ name: 'inbox', count: 25 }], at: Date.parse('2026-12-24T09:00:00Z') };

test('an alert says what, how many, what is usual, where and in which version', () => {
  assert.equal(alertTitle(a), "Observatory's desktop app is failing more than usual");
  assert.equal(alertLine(a), 'Something broke on screen: 41 times in a day, usually 3. On Decisions, in 0.28.0.');
  assert.equal(alertLine({ ...a, fresh: true, version: null, screens: [] }), 'Something broke on screen: 41 times in a day, none in the two weeks before.');
  assert.equal(alertLine({ ...a, screens: [] }), 'Something broke on screen: 41 times in a day, usually 3. In 0.28.0.');
});

test('the fix it starts has the counts and says the screen was not noted when it was not', () => {
  const t = fixTask({ ...a, screens: [], version: null });
  assert.match(t, /desktop app fails more than usual/);
  assert.match(t, /41 times in the 24 hours before 2026-12-24 09:00 UTC; usually 3 a day/);
  assert.match(t, /Version: not noted\n- Screens: not noted/);
});

test('an answer that is not alerts is none', () => {
  assert.deepEqual(readAlerts(undefined), []);
  assert.deepEqual(readAlerts([{ id: 1 }, null, a]), [a]);
});
