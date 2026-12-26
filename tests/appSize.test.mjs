import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_SIZES, appSizeId, lightsPast, toPage, toPoints, zoomOf } from '../src/nebula/appSize.ts';
import { summaryFor } from '../src/nebula/settingsSummary.ts';

test('an unset or unknown app size is medium, drawn as it is', () => {
  for (const prefs of [{}, { appSize: undefined }, { appSize: 'huge' }]) {
    assert.equal(appSizeId(prefs), 'medium');
    assert.equal(zoomOf(prefs), 1);
  }
  assert.equal(zoomOf({ appSize: 'larger' }), 1.2);
});

test('a box on the page lands at its place in the window, and back', () => {
  const box = { x: 100, y: 40, w: 600, h: 400 };
  assert.deepEqual(toPoints(box, 1.2), { x: 120, y: 48, w: 720, h: 480 });
  for (const { zoom } of APP_SIZES) {
    const back = toPage(toPoints(box, zoom), zoom);
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(back[k] - box[k]) < 1e-9, `${k} at ${zoom}`);
  }
});

test('the traffic lights keep their room at every size', () => {
  assert.equal(lightsPast(40, 1), 30);
  assert.equal(lightsPast(4, 1), 66);
  for (const { zoom } of APP_SIZES) assert.ok((40 + lightsPast(40, zoom)) * zoom >= 70, `at ${zoom}`);
  assert.equal(lightsPast(80, 1), 0);
});

test('Appearance says the app size once it is changed', () => {
  const s = { settings: {}, projects: [], cards: {}, agents: {}, update: { kind: 'idle' }, metricsHub: null };
  assert.equal(summaryFor('Appearance', { appSize: 'large' }, s), 'Night watch theme, light or dark with the system, drawn large; terminal text at 13 pt.');
});
