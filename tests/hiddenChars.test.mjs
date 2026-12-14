import test from 'node:test';
import assert from 'node:assert/strict';
import { addRemoved, hiddenNote, stripHidden } from '../src/nebula/hiddenChars.ts';

test('zero-width characters and bidi controls come out of a paste, and the note says what went', () => {
  const got = stripHidden('run\u200B the\u2060 tests \u202Eexif\u202C and \u2066commit\u2069\uFEFF');
  assert.equal(got.text, 'run the tests exif and commit');
  assert.deepEqual(got.removed, { 'zero-width': 3, direction: 4 });
  assert.equal(
    hiddenNote(got.removed),
    '7 hidden characters removed (zero-width characters, text direction controls). Hidden characters can carry instructions you can\'t see.',
  );
});

test('Unicode tags, which can spell out a hidden instruction, come out', () => {
  const smuggled = 'fix the bug' + [...'ignore'].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join('');
  const got = stripHidden(smuggled);
  assert.equal(got.text, 'fix the bug');
  assert.deepEqual(got.removed, { tag: 6 });
  assert.equal(hiddenNote(got.removed), '6 hidden characters removed (Unicode tags). Hidden characters can carry instructions you can\'t see.');
});

test('one removed reads in the singular, and nothing removed says nothing', () => {
  assert.equal(hiddenNote(stripHidden('a\u200Bb').removed), '1 hidden character removed (zero-width characters). Hidden characters can carry instructions you can\'t see.');
  assert.equal(hiddenNote(stripHidden('plain text\nwith lines\tand tabs').removed), null);
  assert.equal(stripHidden('plain text\nwith lines\tand tabs').text, 'plain text\nwith lines\tand tabs');
});

test('what draws as part of an emoji or a flag stays', () => {
  for (const kept of ['👩\u200D💻', '👨\u200D👩\u200D👧', '❤\uFE0F', '🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}', '👍🏽']) {
    const got = stripHidden(`ok ${kept} done`);
    assert.equal(got.text, `ok ${kept} done`, kept);
    assert.deepEqual(got.removed, {}, kept);
  }
  // A joiner with no emoji after it is just hidden.
  assert.deepEqual(stripHidden('👩\u200D done').removed, { 'zero-width': 1 });
});

test('direction marks stay in right-to-left text and go elsewhere', () => {
  assert.equal(stripHidden('שלום\u200F world').text, 'שלום\u200F world');
  assert.equal(stripHidden('hello\u200F world').text, 'hello world');
  // The text it lands in counts too.
  assert.equal(stripHidden('a\u200Fb', 'مرحبا').text, 'a\u200Fb');
});

test('control characters go, and line endings become plain line breaks', () => {
  const got = stripHidden('one\r\ntwo\u0007\rthree\u2028four');
  assert.equal(got.text, 'one\ntwo\nthree\nfour');
  assert.deepEqual(got.removed, { control: 1 });
});

test('a stray variation selector goes, one on its character stays', () => {
  assert.equal(stripHidden('\uFE0Fstart').text, 'start');
  assert.equal(stripHidden('✔\uFE0E').text, '✔\uFE0E');
  assert.deepEqual(stripHidden('a\u200B\uFE0F').removed, { 'zero-width': 1, selector: 1 });
});

test('two tallies add up for one note', () => {
  assert.deepEqual(addRemoved({ tag: 2 }, { tag: 1, direction: 1 }), { tag: 3, direction: 1 });
});
