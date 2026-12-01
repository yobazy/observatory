import test from 'node:test';
import assert from 'node:assert/strict';
import { fixInfiniteDuration, keepPlace, keepVolume, placeOf, resumeAt, volumeOf } from '../src/nebula/mediaPlace.ts';

const store = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

test('a video picks up where you left it, at your speed', () => {
  const s = store();
  assert.equal(placeOf('/a.webm', s), null);
  keepPlace('/a.webm', { time: 42.5, rate: 1.5 }, s);
  assert.deepEqual(placeOf('/a.webm', s), { time: 42.5, rate: 1.5 });
  assert.equal(placeOf('/b.webm', s), null, 'per file');
});

test('only the latest hundred places are kept', () => {
  const s = store();
  for (let i = 0; i < 105; i++) keepPlace(`/v${i}.mp4`, { time: i, rate: 1 }, s);
  assert.equal(placeOf('/v0.mp4', s), null);
  assert.equal(placeOf('/v4.mp4', s), null);
  assert.deepEqual(placeOf('/v5.mp4', s), { time: 5, rate: 1 });
  keepPlace('/v5.mp4', { time: 6, rate: 1 }, s);
  keepPlace('/new.mp4', { time: 1, rate: 1 }, s);
  assert.deepEqual(placeOf('/v5.mp4', s), { time: 6, rate: 1 }, 'kept again, it counts as the latest');
});

test('a broken place is no place', () => {
  const s = store();
  s.setItem('observatory.videoPlaces', '{"/a.mp4":{"time":"x","rate":1},"/b.mp4":{"time":1,"rate":0}}');
  assert.equal(placeOf('/a.mp4', s), null);
  assert.equal(placeOf('/b.mp4', s), null);
  s.setItem('observatory.videoPlaces', 'not json');
  assert.equal(placeOf('/a.mp4', s), null);
});

test('every video shares one volume and mute', () => {
  const s = store();
  assert.deepEqual(volumeOf(s), { volume: 1, muted: false });
  keepVolume({ volume: 0.4, muted: true }, s);
  assert.deepEqual(volumeOf(s), { volume: 0.4, muted: true });
  s.setItem('observatory.videoVolume', '{"volume":7}');
  assert.deepEqual(volumeOf(s), { volume: 1, muted: false }, 'out of range');
});

test('a finished video starts over', () => {
  assert.equal(resumeAt(30, 120), 30);
  assert.equal(resumeAt(119.5, 120), 0);
  assert.equal(resumeAt(0, 120), 0);
  assert.equal(resumeAt(30, Infinity), 0, 'length not known');
  assert.equal(resumeAt(30, NaN), 0);
});

function fakeVideo(duration) {
  const on = new Map();
  return {
    duration,
    currentTime: 0,
    seeks: [],
    addEventListener(t, f) {
      on.set(t, [...(on.get(t) ?? []), f]);
    },
    removeEventListener(t, f) {
      on.set(t, (on.get(t) ?? []).filter((g) => g !== f));
    },
    fire(t) {
      for (const f of on.get(t) ?? []) f();
    },
    listening: () => [...on.values()].flat().length,
  };
}

test('a recording that says it lasts forever is made to say how long it is', () => {
  const v = fakeVideo(Infinity);
  let ready = 0;
  fixInfiniteDuration(v, () => ready++);
  assert.ok(v.currentTime > 1e100, 'seeks past the end to find it');
  v.fire('timeupdate');
  assert.equal(ready, 0, 'still forever');
  v.duration = 93.2;
  v.fire('durationchange');
  assert.equal(ready, 1);
  assert.equal(v.currentTime, 0, 'back to the start');
  assert.equal(v.listening(), 0);
  v.fire('timeupdate');
  assert.equal(ready, 1, 'only once');
});

test('a video with a length is ready at once, and leaving early stops listening', () => {
  const v = fakeVideo(12);
  let ready = 0;
  fixInfiniteDuration(v, () => ready++);
  assert.equal(ready, 1);
  assert.equal(v.currentTime, 0, 'no seeking');
  const w = fakeVideo(Infinity);
  const stop = fixInfiniteDuration(w, () => ready++);
  stop();
  assert.equal(w.listening(), 0);
});
