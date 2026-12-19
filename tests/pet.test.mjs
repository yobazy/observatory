import test from 'node:test';
import assert from 'node:assert/strict';
import { H, SCALE, SCOPE_AT, SCOPE_W, W } from '../src/components/petBrain.ts';
import { BOOK, EYE_COL, FRAMES, LAPTOP, PROP_W, TELESCOPE, TELESCOPE_W } from '../src/components/petFrames.ts';

test('every frame, and the telescope, is the size the sprite draws', () => {
  for (const [name, rows] of Object.entries(FRAMES)) {
    assert.equal(rows.length, H, name);
    for (const r of rows) assert.equal(r.length, W, `${name}: ${r}`);
  }
  assert.equal(TELESCOPE.length, H);
  for (const r of TELESCOPE) assert.equal(r.length, TELESCOPE_W);
  assert.equal(SCOPE_W, TELESCOPE_W * SCALE);
  for (const prop of [LAPTOP, BOOK]) {
    assert.equal(prop.length, H);
    for (const r of prop) assert.equal(r.length, PROP_W);
  }
});

test("the telescope points right, its eyepiece at the cat's eye", () => {
  // The eyepiece is the leftmost pixel of the tube, over the right eye.
  const eyeRows = FRAMES.gazeA.flatMap((r, y) => (r.slice(EYE_COL, EYE_COL + 2).includes('K') ? [y] : []));
  assert.ok(eyeRows.length > 0);
  for (const y of eyeRows) assert.equal(TELESCOPE[y][0], 'E', `row ${y}`);
  // The hood, the far end, is at the right.
  const top = TELESCOPE.find((r) => r.replace(/\./g, ''));
  assert.ok(top.trimEnd().endsWith('H') && !top.startsWith('H'));
  // And it stands with its eyepiece at that eye.
  assert.equal(SCOPE_AT, EYE_COL * SCALE);
});

test('the working line\'s cat acts out the step under way', async () => {
  const { DESK, NAP_AFTER, PACE, deskStep, doingNow } = await import('../src/components/workCat.ts');
  const run = (doing, ticks) => {
    let d = DESK;
    const frames = new Set();
    for (let i = 0; i < ticks; i++) {
      d = deskStep(d, doing);
      frames.add(d.frame);
      assert.ok(d.x >= 0 && d.x <= PACE, `${doing} stays on its line`);
    }
    return { d, frames };
  };
  assert.deepEqual([...run('edit', 40).frames].sort(), ['typeA', 'typeB']);
  assert.deepEqual([...run('read', 40).frames].sort(), ['readA', 'readB']);
  assert.ok(run('web', 40).frames.has('gazeA'));
  // Pacing goes both ways, and anything else brings it back to its props.
  const paced = run('run', 60).d;
  assert.ok(paced.x > 0 || paced.dir === -1);
  assert.equal(deskStep(paced, 'edit').x, 0);
  // Every frame it uses is one the sprite can draw.
  for (const doing of ['edit', 'read', 'run', 'web', 'wait', 'other', 'think', 'nap']) {
    for (const f of run(doing, 50).frames) assert.ok(FRAMES[f], `${doing}: ${f}`);
  }
  // One thing for two minutes and it naps, with a z; a new step wakes it.
  assert.equal(doingNow('run', NAP_AFTER), 'nap');
  assert.equal(doingNow(null, 1000), 'think');
  const napping = run('nap', 3).d;
  assert.equal(napping.frame, 'sleep');
  assert.equal(napping.bubble, 'z');
  assert.equal(deskStep(napping, 'edit').bubble, null);
  // A sweat outlasts its ticks, then clears.
  let d = { ...DESK, bubble: 'sweat', bubbleLeft: 2 };
  for (let i = 0; i < 3; i++) d = deskStep(d, 'run');
  assert.equal(d.bubble, null);
});

