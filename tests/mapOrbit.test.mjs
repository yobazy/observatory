import test from 'node:test';
import assert from 'node:assert/strict';

const { nearSlow, spinTarget, easeToward, stepSpin, orbitPace, orbits, orbitOffset, orbitShifts, cardLine, cardPlace, CARD, ORBIT } = await import('../src/nebula/orbit.ts');
const { MAP } = await import('../src/nebula/map.ts');
const { SETTLING_FPS, STEADY_FPS } = await import('../src/nebula/plate.ts');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('nearSlow: full speed away from the pointer, the floor on top of a star', () => {
  assert.equal(nearSlow(null), 1);
  assert.equal(nearSlow(ORBIT.near), 1);
  assert.equal(nearSlow(ORBIT.near * 3), 1);
  assert.equal(nearSlow(0), ORBIT.floor);
  assert.equal(nearSlow(-5), ORBIT.floor);
  assert.equal(nearSlow(Number.NaN), 1);
});

test('nearSlow: slows smoothly and steadily as the pointer comes closer', () => {
  let prev = 1;
  for (let d = ORBIT.near; d >= 0; d -= 10) {
    const v = nearSlow(d);
    assert.ok(v <= prev + 1e-12, `slower at ${d}`);
    assert.ok(v >= ORBIT.floor && v <= 1);
    prev = v;
  }
  // Smooth at both ends: hardly any change just inside the radius or just off a star.
  assert.ok(1 - nearSlow(ORBIT.near - 1) < 0.001);
  assert.ok(nearSlow(1) - ORBIT.floor < 0.001);
  close(nearSlow(ORBIT.near / 2), ORBIT.floor + (1 - ORBIT.floor) / 2);
});

test('easeToward: moves part way each step, lands, and holds with no time', () => {
  assert.equal(easeToward(1, 0, 0), 1);
  const a = easeToward(1, 0, ORBIT.ease);
  close(a, Math.exp(-1));
  let v = 1;
  for (let i = 0; i < 100; i++) v = easeToward(v, 0, 0.05);
  assert.equal(v, 0);
  // Frame rate doesn't change where it gets to.
  let fast = 1;
  for (let i = 0; i < 10; i++) fast = easeToward(fast, 0.2, 0.02);
  close(fast, easeToward(1, 0.2, 0.2), 1e-9);
});

test('stepSpin: turns at omega at full speed, and eases to a stop when held', () => {
  const s = stepSpin({ angle: 0, speed: 1 }, 1, 0.5, 0.1);
  close(s.angle, 0.05);
  assert.equal(s.speed, 1);
  let h = { angle: 1, speed: 1 };
  const angles = [];
  for (let i = 0; i < 60; i++) {
    h = stepSpin(h, 0, 0.05, 0.1);
    angles.push(h.angle);
  }
  assert.equal(h.speed, 0);
  // It slows rather than stopping dead, and once stopped holds still.
  assert.ok(angles[1] - angles[0] > angles[10] - angles[9]);
  assert.equal(angles[59], angles[58]);
  assert.ok(stepSpin({ angle: 6.2, speed: 1 }, 1, 1, 1).angle < 2 * Math.PI);
});

test('orbits: threads turn about their lead; dragged ones and dragged leads stay put', () => {
  const stars = [
    { id: 'la', kind: 'lead', project: 'pa', x: 200, y: 200, state: 'idle', name: 'A' },
    { id: 't1', kind: 'thread', project: 'pa', x: 300, y: 200, state: 'running', name: 't1' },
    { id: 't2', kind: 'thread', project: 'pa', x: 100, y: 200, state: 'done', name: 't2' },
    { id: 'lb', kind: 'lead', project: 'pb', x: 600, y: 200, state: 'idle', name: 'B' },
    { id: 't3', kind: 'thread', project: 'pb', x: 700, y: 200, state: 'running', name: 't3' },
    { id: 'project:pc', kind: 'lead', project: 'pc', x: 900, y: 200, state: 'idle', name: 'C', placeholder: true },
  ];
  const clusters = [
    { project: 'pa', name: 'A', lead: 'la', r: 140 },
    { project: 'pb', name: 'B', lead: 'lb', r: 50 },
    { project: 'pc', name: 'C', lead: 'project:pc', r: 70 },
  ];
  const all = orbits(stars, clusters, {});
  assert.deepEqual(all.map((o) => [o.lead, o.ids]), [['la', ['t1', 't2']], ['lb', ['t3']]]);
  assert.equal(all[0].cx, 200);
  close(all[0].omega, ORBIT.pace / 140);
  close(all[1].omega, ORBIT.pace / MAP.ring);
  const moved = orbits(stars, clusters, { t2: { x: 0, y: 0 }, lb: { x: 1, y: 1 } });
  assert.deepEqual(moved.map((o) => [o.lead, o.ids]), [['la', ['t1']]]);
});

test('orbitOffset: a quarter turn about the lead, and none for the lead itself', () => {
  const o = orbitOffset(300, 200, 200, 200, Math.PI / 2);
  close(o.dx, -100, 1e-9);
  close(o.dy, 100, 1e-9);
  const still = orbitOffset(200, 200, 200, 200, 1.3);
  close(still.dx, 0);
  close(still.dy, 0);
  const none = orbitOffset(321, 45, 200, 200, 0);
  close(none.dx, 0);
  close(none.dy, 0);
});

test('spinTarget: stops when held, full speed with no pointer, slows by on-screen distance', () => {
  const pts = [{ x: 100, y: 100 }, { x: 300, y: 100 }];
  assert.equal(spinTarget(pts, { x: 100, y: 100 }, 1, true), 0);
  assert.equal(spinTarget(pts, null, 1, true), 0);
  assert.equal(spinTarget(pts, null, 1, false), 1);
  assert.equal(spinTarget([], { x: 0, y: 0 }, 1, false), 1);
  // The nearest star counts.
  assert.equal(spinTarget(pts, { x: 300, y: 100 }, 1, false), ORBIT.floor);
  close(spinTarget(pts, { x: 100, y: 170 }, 1, false), nearSlow(70));
  // Zoomed out, the same map distance is nearer on screen, so it's slower.
  assert.ok(spinTarget(pts, { x: 100, y: 200 }, 0.5, false) < spinTarget(pts, { x: 100, y: 200 }, 1, false));
  assert.equal(spinTarget(pts, { x: 100, y: 200 }, 2, false), 1);
});

test('orbitPace: quick while easing, slow while steady, none when stopped or still', () => {
  assert.equal(orbitPace([{ speed: 0.5, target: 1 }], false), SETTLING_FPS);
  assert.equal(orbitPace([{ speed: 1, target: 1 }, { speed: 0.12, target: 0.12 }], false), STEADY_FPS);
  assert.equal(orbitPace([{ speed: 0, target: 0 }], false), 0);
  // Out of focus or less motion asked: nothing, even mid-ease.
  assert.equal(orbitPace([{ speed: 0.5, target: 1 }], true), 0);
  assert.equal(orbitPace([], false), 0);
  // Stopped but about to start again: it keeps going.
  assert.equal(orbitPace([{ speed: 0, target: 1 }], false), SETTLING_FPS);
});

test('hovering eases the scene to a stop and leaving brings it back', () => {
  const omega = 0.1;
  let s = { angle: 0, speed: 1 };
  let frames = 0;
  while (orbitPace([{ speed: s.speed, target: 0 }], false) && frames < 200) {
    s = stepSpin(s, 0, 1 / SETTLING_FPS, omega);
    frames++;
  }
  assert.equal(s.speed, 0);
  // Mostly stopped within a second or two, not at once.
  assert.ok(frames > 5 && frames < 3 * SETTLING_FPS, `${frames} frames`);
  const stopped = s.angle;
  s = stepSpin(s, 0, 1, omega);
  assert.equal(s.angle, stopped);
  s = stepSpin(s, 1, 1 / SETTLING_FPS, omega);
  assert.ok(s.speed > 0 && s.speed < 0.2, 'eases back in');
});

test('orbitShifts: each ring turned by its own angle; others left alone', () => {
  const rings = [
    { lead: 'la', cx: 0, cy: 0, omega: 0.1, ids: ['t1'] },
    { lead: 'lb', cx: 100, cy: 0, omega: 0.1, ids: ['t2', 'gone'] },
  ];
  const at = new Map([
    ['t1', { x: 10, y: 0 }],
    ['t2', { x: 110, y: 0 }],
    ['t3', { x: 50, y: 50 }],
  ]);
  const out = orbitShifts(rings, at, (lead) => (lead === 'la' ? Math.PI : 0));
  close(out.get('t1').dx, -20);
  close(out.get('t1').dy, 0);
  close(out.get('t2').dx, 0);
  assert.equal(out.has('t3'), false);
  assert.equal(out.has('gone'), false);
});

test('cardLine: the question when waiting, else the screen, else the last prompt', () => {
  assert.deepEqual(cardLine('waiting', { ask: 'Do you want to proceed?', screen: 'Bash(rm -rf build)', prompt: 'clean up' }), {
    label: 'Asking',
    text: 'Do you want to proceed?',
  });
  assert.deepEqual(cardLine('running', { ask: 'x', screen: '  Running   tests…  ' }), { label: 'Now', text: 'Running tests…' });
  assert.deepEqual(cardLine('done', { screen: 'All 12 tests pass.' }), { label: 'Last', text: 'All 12 tests pass.' });
  assert.deepEqual(cardLine('waiting', { screen: null, ask: '  ', prompt: 'Fix the\nflaky test' }), { label: 'Asked', text: 'Fix the flaky test' });
  assert.equal(cardLine('idle', {}), null);
});

test('cardPlace: beside the star with room, else below or above it, never over it', () => {
  const box = { w: 1000, h: 700 };
  assert.deepEqual(cardPlace(200, 300, 20, box), { left: 220, top: 276 });
  // No room on the right: on the left, its edge clear of the star.
  assert.deepEqual(cardPlace(900, 300, 20, box), { left: 900 - 20 - CARD.w, top: 276 });
  // Kept inside top and bottom.
  assert.equal(cardPlace(200, 5, 20, box).top, CARD.pad);
  assert.equal(cardPlace(200, 690, 20, box).top, box.h - CARD.h);
  // Too narrow for either side: below the star, then above it near the bottom.
  const narrow = { w: 400, h: 600 };
  const below = cardPlace(240, 200, 20, narrow);
  assert.equal(below.top, 220);
  assert.ok(below.left >= CARD.pad && below.left + CARD.w <= narrow.w - CARD.pad);
  assert.deepEqual(cardPlace(240, 550, 20, narrow), { left: 240 - CARD.w / 2, bottom: 70 });
});
