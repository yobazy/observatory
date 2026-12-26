import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_SIZES, appSizeId, FRAME_SCALE, lightsPast, overScale, pickSpot, stageFor, toPoints, zoomOf } from '../src/nebula/appSize.ts';
import { summaryFor } from '../src/nebula/settingsSummary.ts';

test('an unset or unknown app size is medium, drawn as it is', () => {
  for (const prefs of [{}, { appSize: undefined }, { appSize: 'huge' }]) {
    assert.equal(appSizeId(prefs), 'medium');
    assert.equal(zoomOf(prefs), 1);
  }
  assert.equal(zoomOf({ appSize: 'larger' }), 1.2);
});

test('a box on the page lands at its place in the window', () => {
  const box = { x: 100, y: 40, w: 600, h: 400 };
  assert.deepEqual(toPoints(box, 1.2), { x: 120, y: 48, w: 720, h: 480 });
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

const near = (got, want, what) => {
  for (const k of Object.keys(want)) assert.ok(Math.abs(got[k] - want[k]) < 1e-9, `${what}: ${k} is ${got[k]}, not ${want[k]}`);
};
const SMALL = zoomOf({ appSize: 'small' });
const LARGER = zoomOf({ appSize: 'larger' });

test('Phone and Tablet are exact in a webview over the page, at Small and Larger', () => {
  for (const zoom of [SMALL, LARGER])
    for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
      const stage = stageFor(size, zoom);
      // As nativeView.ts places it; the webview's own zoom is 1, so its page gets these points.
      const placed = toPoints({ x: 0, y: 0, w: stage.width, h: stage.height }, zoom);
      near(placed, { w: size.width, h: size.height }, `${size.width} at ${zoom}`);
    }
  assert.equal(stageFor(undefined, LARGER), undefined);
});

test('a pick in a webview over the page lands on what was picked, at Small and Larger', () => {
  const at = { left: 100, top: 50 };
  const rect = { x: 200, y: 80, width: 50, height: 20 };
  for (const zoom of [SMALL, LARGER]) {
    // In window points: the page's corner, then the box in the webview's own pixels.
    const seen = toPoints(pickSpot(rect, at, overScale(zoom)), zoom);
    near(seen, { x: 100 * zoom + 200, y: 50 * zoom + 80, w: 50, h: 20 }, `at ${zoom}`);
    const zoomedTab = toPoints(pickSpot(rect, at, overScale(zoom, 1.5)), zoom);
    near(zoomedTab, { x: 100 * zoom + 300, y: 50 * zoom + 120, w: 75, h: 30 }, `a tab at 150% at ${zoom}`);
  }
});

test('a pick in a frame is already in page pixels, whatever the app size', () => {
  const rect = { x: 200, y: 80, width: 50, height: 20 };
  assert.deepEqual(pickSpot(rect, { left: 100, top: 50 }, FRAME_SCALE), { x: 300, y: 130, w: 50, h: 20 });
});
