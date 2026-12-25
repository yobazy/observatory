import test from 'node:test';
import assert from 'node:assert/strict';
import { fileHref, keptFileHref } from '../src/nebula/fileLinks.ts';
import { addReaderFile, backgroundLink } from '../src/nebula/readerFileTabs.ts';

const link = 'sandbox:/mnt/data/Nebula-Attention-Hub.md';
const path = '/mnt/data/Nebula-Attention-Hub.md';

test('Reader opens a sandbox Markdown link in the background only with Command or Ctrl', () => {
  const target = fileHref(keptFileHref(link));
  assert.deepEqual(target, { path });
  assert.equal(backgroundLink({ metaKey: false, ctrlKey: false }, target.path), false);
  for (const metaKey of [true, false]) {
    const click = { metaKey, ctrlKey: !metaKey };
    assert.equal(backgroundLink(click, target.path), true);
    assert.equal(backgroundLink(click, 'docs/notes.MARKDOWN'), true);
    assert.equal(backgroundLink(click, 'docs/notes.mdx'), true);
    assert.equal(backgroundLink(click, 'docs/notes.md.png'), false);
  }
});

test('a Reader tab retains the resolved machine and thread, even with the same path locally', () => {
  const local = { path, kind: 'markdown' };
  const remote = { ...local, machine: 'linux', from: 'thread' };
  const files = addReaderFile([local], remote);
  assert.deepEqual(files, [local, remote]);
  const again = { ...remote, goto: { line: 12, key: 3 } };
  assert.deepEqual(addReaderFile(files, again), [local, again]);
});
