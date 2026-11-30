import test from 'node:test';
import assert from 'node:assert/strict';
import { arrowHead, boxOf, fitScale, isMark, markupPrompt } from '../src/nebula/markup.ts';

test('a big picture scales down to the pixel budget, a small one stays', () => {
  assert.equal(fitScale(1200, 800), 1);
  const k = fitScale(4000, 3000, 4_000_000);
  assert.ok(Math.abs(4000 * k * 3000 * k - 4_000_000) < 1);
  assert.equal(fitScale(0, 100), 1);
});

test('a box is the same whichever way it was dragged', () => {
  assert.deepEqual(boxOf({ x: 50, y: 80 }, { x: 10, y: 20 }), { x: 10, y: 20, w: 40, h: 60 });
});

test('an arrowhead sits behind its tip, either side of the line', () => {
  const [l, r] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
  assert.ok(l.x < 100 && r.x < 100);
  assert.ok(Math.sign(l.y) === -Math.sign(r.y));
});

test('a click without a drag makes no mark', () => {
  assert.ok(!isMark({ kind: 'arrow', color: '#f00', from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }));
  assert.ok(isMark({ kind: 'box', color: '#f00', from: { x: 1, y: 1 }, to: { x: 40, y: 30 } }));
  assert.ok(!isMark({ kind: 'text', color: '#f00', at: { x: 1, y: 1 }, text: '  ' }));
  assert.ok(!isMark({ kind: 'pen', color: '#f00', points: [{ x: 1, y: 1 }] }));
});

test('the prompt names the picture and says what it is for', () => {
  assert.equal(
    markupPrompt('the page at http://localhost:5199/', '/tmp/m.png', 2, ''),
    "Here's a screenshot of the page at http://localhost:5199/, marked up to show what to change: /tmp/m.png\n\n" +
      'Please look at it and make the changes it points to.',
  );
  assert.equal(
    markupPrompt('/repo/mock.html', '/tmp/m.png', 0, 'Too much padding up top'),
    "Here's a screenshot of /repo/mock.html: /tmp/m.png\n\nToo much padding up top",
  );
});
