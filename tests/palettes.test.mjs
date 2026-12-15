import test from 'node:test';
import assert from 'node:assert/strict';

const { LOOKS, paletteOf, contrast, lookOf } = await import('../src/nebula/palettes.ts');

// Text reads on every surface it sits on, in every theme and shade: body and
// muted text to WCAG AA (4.5), faint hints and the accent to 3.
for (const look of LOOKS) {
  for (const shade of ['dark', 'black', 'light']) {
    test(`${look.label} ${shade} reads`, () => {
      const p = paletteOf(look.id, shade);
      for (const ground of ['night', 'panel', 'raised', 'bubble']) {
        assert.ok(contrast(p.text, p[ground]) >= 7, `text on ${ground}: ${contrast(p.text, p[ground]).toFixed(2)}`);
        assert.ok(contrast(p.muted, p[ground]) >= 4.5, `muted on ${ground}: ${contrast(p.muted, p[ground]).toFixed(2)}`);
        assert.ok(contrast(p.faint, p[ground]) >= 3, `faint on ${ground}: ${contrast(p.faint, p[ground]).toFixed(2)}`);
        assert.ok(contrast(p.accent, p[ground]) >= 3, `accent on ${ground}: ${contrast(p.accent, p[ground]).toFixed(2)}`);
      }
      assert.ok(contrast(p.text, p.term) >= 7, 'text on the terminal');
    });
  }
}

test('every theme has its own id, and an unknown one is Night watch', () => {
  assert.equal(new Set(LOOKS.map((l) => l.id)).size, LOOKS.length);
  assert.equal(lookOf('nope').id, 'night');
  assert.equal(lookOf(undefined).id, 'night');
});

test('black is the dark palette pressed to black', () => {
  for (const look of LOOKS) {
    const b = paletteOf(look.id, 'black');
    assert.equal(b.night, '#000000');
    assert.equal(b.term, '#000000');
    assert.equal(b.text, look.dark.text);
  }
});
