import test from 'node:test';
import assert from 'node:assert/strict';
import { imagesIn, withoutImages } from '../src/nebula/replyImages.ts';

test('a picture in backticks keeps the spaces in its path', () => {
  assert.deepEqual(imagesIn('Picture: `/home/me/vault/Garden Notes/Order list - draft.png`'), [
    '/home/me/vault/Garden Notes/Order list - draft.png',
  ]);
  assert.deepEqual(imagesIn('`/tmp/a.png /tmp/b.png`'), ['/tmp/a.png', '/tmp/b.png']);
});

test('pictures named by ~/, from the checkout or as a Markdown image count, once each, in order', () => {
  assert.deepEqual(
    imagesIn('Before /tmp/before.png, then `~/shots/after.png` and `docs/ui/side.webp`.\n\n![The map](</tmp/my map.png>) ![x](/tmp/a%20b.png) again /tmp/before.png'),
    ['/tmp/before.png', '~/shots/after.png', 'docs/ui/side.webp', '/tmp/my map.png', '/tmp/a b.png'],
  );
});

test('a picture on the web, a command and a bare name are not files to draw', () => {
  assert.deepEqual(imagesIn('![x](https://evil.test/track.png) `https://a.test/b.png` `logo.png` and docs/side.png'), []);
  assert.deepEqual(imagesIn('`convert in.png out.png`'), []);
});

test("an option's label drops the path its picture is drawn for, unless that's all it says", () => {
  assert.equal(withoutImages('Tight rows `/tmp/a b.png`'), 'Tight rows');
  assert.equal(withoutImages('Tight rows (`/tmp/a.png`), my pick'), 'Tight rows, my pick');
  assert.equal(withoutImages('Roomy: /tmp/b.png'), 'Roomy');
  assert.equal(withoutImages('`/tmp/a.png`'), '`/tmp/a.png`');
});

test('raw path names are literal and sandbox destinations decode exactly once', () => {
  assert.deepEqual(imagesIn('/tmp/a%2Fb.png `/tmp/c%20d.png`'), ['/tmp/a%2Fb.png', '/tmp/c%20d.png']);
  const href = 'sandbox:/mnt/data/a%20b%2520.png';
  for (const text of [href, `\`${href}\``, `![photo](${href})`, `[photo](${href})`]) {
    assert.deepEqual(imagesIn(text), ['/mnt/data/a b%20.png']);
  }
  assert.deepEqual(imagesIn('sandbox:/%ZZ.png sandbox://host/a.png'), []);
});
