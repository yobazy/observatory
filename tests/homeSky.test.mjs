import test from 'node:test';
import assert from 'node:assert/strict';
import { hourOf, MOST_PROJECTS, MOST_STARS, SKY_BOX, skyOf } from '../src/nebula/homeSky.ts';

const thread = (id, light = 'quiet', at = 0) => ({ id, light, at });
const project = (id, n = 3) => ({ id, threads: Array.from({ length: n }, (_, i) => thread(`${id}-t${i}`, 'quiet', i)) });
const many = (n, each) => Array.from({ length: n }, (_, i) => project(`p${i}`, each));

test('a star stays put when its thread changes state', () => {
  const at = (sky) => Object.fromEntries(sky.flatMap((c) => c.stars.map((s) => [s.id, [s.x, s.y]])));
  const before = many(5, 4);
  const after = before.map((p) => ({ ...p, threads: p.threads.map((t) => ({ ...t, light: 'running', at: 99 })) }));
  assert.deepEqual(at(skyOf(after)), at(skyOf(before)));
});

test('every star is in the sky, and no two projects share a patch', () => {
  const sky = skyOf(many(40, 30));
  assert.equal(sky.length, MOST_PROJECTS);
  const patches = new Set();
  for (const c of sky) {
    assert.equal(c.stars.length, MOST_STARS);
    const w = (SKY_BOX.right - SKY_BOX.left) / 6;
    const h = (SKY_BOX.bottom - SKY_BOX.top) / 2;
    const own = new Set(c.stars.map((s) => `${Math.floor((s.x - SKY_BOX.left) / w)},${Math.floor((s.y - SKY_BOX.top) / h)}`));
    assert.equal(own.size, 1);
    patches.add([...own][0]);
    for (const s of c.stars) assert.ok(s.x > SKY_BOX.left && s.x < SKY_BOX.right && s.y > SKY_BOX.top && s.y < SKY_BOX.bottom);
  }
  assert.equal(patches.size, MOST_PROJECTS);
});

test('with too many to show, what waits on you is always there', () => {
  const crowd = many(30, 20);
  crowd[29].threads[0].light = 'waiting';
  assert.ok(skyOf(crowd).some((c) => c.stars.some((s) => s.light === 'waiting')));
});

test('no threads, no stars', () => {
  assert.deepEqual(skyOf([]), []);
  assert.deepEqual(skyOf([project('p', 0)]), []);
});

test('the question goes with the hour', () => {
  const asks = [3, 7, 11, 14, 19, 23].map((h) => [hourOf(h).sky, hourOf(h).ask.slice('What needs doing '.length)]);
  assert.deepEqual(asks, [
    ['night', 'tonight?'],
    ['dawn', 'this morning?'],
    ['day', 'this morning?'],
    ['day', 'this afternoon?'],
    ['dusk', 'this evening?'],
    ['night', 'tonight?'],
  ]);
});
