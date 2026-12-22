import test from 'node:test';
import assert from 'node:assert/strict';
import { sentParts } from '../src/nebula/sentParts.ts';
import { withPastes } from '../src/nebula/pastes.ts';

const DIR = '/home/me/.local/share/dev.bazil.observatory/pastes/01M9S3D6E5SFE6FX5T5JNKWNDY';

test('long pastes come out of the words and show as attachments', () => {
  const sent = withPastes('Heres our conversation:', [
    { id: 'a', path: `${DIR}/paste-1797813189802.txt`, lines: 300, chars: 9000 },
    { id: 'b', path: `${DIR}/paste-1797813265110.txt`, lines: 80, chars: 4000 },
  ]);
  const got = sentParts(sent);
  assert.equal(got.text, 'Heres our conversation:');
  assert.deepEqual(got.pastes, [`${DIR}/paste-1797813189802.txt`, `${DIR}/paste-1797813265110.txt`]);
});

test('a quoted paste path, and one with a counter, are attachments too', () => {
  const path = '/Users/me/Library/Application Support/dev.bazil.observatory/pastes/t1/paste-17978-2.txt';
  const got = sentParts(withPastes('look', [{ id: 'a', path, lines: 50, chars: 3000 }]));
  assert.equal(got.text, 'look');
  assert.deepEqual(got.pastes, [path]);
});

test('a message that was only a paste has no words left', () => {
  const got = sentParts(`@${DIR}/paste-1.txt`);
  assert.equal(got.text, '');
  assert.equal(got.pastes.length, 1);
});

test('pictures and videos come out of the words, wherever they were', () => {
  const got = sentParts("this looks off /tmp/shot.png '/Users/me/Screen Recording.mov' see?");
  assert.equal(got.text, 'this looks off see?');
  assert.deepEqual(got.pictures, ['/tmp/shot.png']);
  assert.deepEqual(got.videos, ['/Users/me/Screen Recording.mov']);
});

test('other @ references and paths stay in the words', () => {
  const text = 'read @src/app.ts and @/tmp/notes.txt, and /tmp/pastes/x/paste-1.txt without an @';
  const got = sentParts(text);
  assert.equal(got.text, text);
  assert.deepEqual(got.pastes, []);
});

test('the same paste twice shows once', () => {
  const got = sentParts(`one @${DIR}/paste-1.txt two @${DIR}/paste-1.txt`);
  assert.equal(got.text, 'one two');
  assert.equal(got.pastes.length, 1);
});
