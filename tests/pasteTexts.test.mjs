import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPasteText, onPasteText, pasteText } from '../src/nebula/pasteTexts.ts';

test("a read that failed while pc was away isn't kept, so the next ask gets the text", async () => {
  const path = '/data/pastes/t1/paste-1.txt';
  await loadPasteText(path, () => Promise.reject('pc is unreachable, so this can\'t reach it. Retry once it\'s back.'));
  assert.equal(pasteText(path), undefined, 'still unknown, not "not there"');
  await loadPasteText(path, () => Promise.resolve('one\ntwo'));
  assert.equal(pasteText(path), 'one\ntwo');
});

test('a file the machine says is gone is kept as gone, and not asked again', async () => {
  const path = '/data/pastes/t1/paste-2.txt';
  let asked = 0;
  const read = () => (asked++, Promise.resolve(null));
  await loadPasteText(path, read);
  await loadPasteText(path, read);
  assert.equal(pasteText(path), null);
  assert.equal(asked, 1);
});

test('a chip opened before its text came is told when it comes', async () => {
  const path = '/data/pastes/t1/paste-3.txt';
  let arrive;
  const loading = loadPasteText(path, () => new Promise((r) => (arrive = r)));
  // The peek is open and showing nothing yet.
  assert.equal(pasteText(path), undefined);
  const seen = [];
  const off = onPasteText(() => seen.push(pasteText(path)));
  arrive('the pasted text');
  await loading;
  off();
  assert.deepEqual(seen, ['the pasted text']);
});

test('two chips asking at once read the file once', async () => {
  const path = '/data/pastes/t1/paste-4.txt';
  let asked = 0;
  const read = () => (asked++, Promise.resolve('x'));
  await Promise.all([loadPasteText(path, read), loadPasteText(path, read)]);
  assert.equal(asked, 1);
});
