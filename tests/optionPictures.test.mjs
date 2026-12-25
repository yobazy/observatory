// Which picture is which option's (optionPictures.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { optionPictures } from '../src/nebula/optionPictures.ts';
import { readCard } from '../src/nebula/replycard.ts';

const of = (needs, more = '') => {
  const card = readCard(`**Ready.**\n\n✅ Drawn · ⚪ Nothing committed\n\n${more}\n\n**Needs you**\n${needs}`);
  return card.asks.map((a) => optionPictures(card, a));
};

test('a picture named in an option is that option’s', () => {
  assert.deepEqual(of('1. Which one?  A Dark `/s/a.png` · B Light `/s/b.png`'), [{ A: ['/s/a.png'], B: ['/s/b.png'] }]);
});

test('a line that opens with an option’s letter gives it its picture', () => {
  assert.deepEqual(of('1. Which one?  A Dark · B Light', 'A: `/s/a.png`\n**Option B** `/s/b.png`'), [{ A: ['/s/a.png'], B: ['/s/b.png'] }]);
});

test('a picture two options claim is nobody’s', () => {
  assert.deepEqual(of('1. Which one?  A Dark `/s/a.png` · B Light `/s/a.png`'), [{}]);
});

test('a picture with no letter is nobody’s', () => {
  assert.deepEqual(of('1. Which one?  A Dark · B Light', 'Both together: `/s/both.png`'), [{}]);
});

test('with two questions, a lettered line could be either’s, so it is neither’s', () => {
  assert.deepEqual(of('1. Which one?  A Dark · B Light\n2. When?  A Now · B Later', 'A: `/s/a.png`'), [{}, {}]);
});
