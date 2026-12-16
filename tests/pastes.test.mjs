import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSING, fileRef, goesToFile, keepPastes, onPastes, pasteLabel, pastesBlock, pastesFor, withPastes } from '../src/nebula/pastes.ts';

test("a save that finishes after its box closed still reaches the thread's next box", () => {
  const heard = [];
  const off = onPastes((id) => heard.push(id));
  keepPastes('t9', [{ id: 'a', path: null, lines: 600, chars: 9000 }]);
  // The box closed and opened again; the old box's save lands now.
  keepPastes('t9', pastesFor('t9').map((p) => ({ ...p, path: '/tmp/a.txt' })));
  off();
  assert.deepEqual(heard, ['t9', 't9']);
  assert.equal(pastesFor('t9')[0].path, '/tmp/a.txt');
  keepPastes('t9', []);
});

const lines = (n, width = 10) => Array.from({ length: n }, (_, i) => `${i}`.padEnd(width, 'x')).join('\n');

test('a paste over 2,000 characters or 40 lines goes in as a file', () => {
  assert.equal(goesToFile('x'.repeat(2000)), false);
  assert.equal(goesToFile('x'.repeat(2001)), true);
  assert.equal(goesToFile(lines(40, 2)), false);
  assert.equal(goesToFile(lines(41, 2)), true);
  assert.equal(goesToFile(lines(500)), true);
  assert.equal(goesToFile('fix the cart'), false);
});

test('a paste over 256 KB always goes in as a file, counted in bytes', () => {
  // Few characters, many bytes: 70,000 four-byte emoji are 280 KB.
  const heavy = '😀'.repeat(70_000);
  assert.equal(goesToFile(heavy), true);
});

test('a path is written the way Claude Code reads it after @', () => {
  assert.equal(fileRef('/tmp/pastes/a/paste-1.txt'), '@/tmp/pastes/a/paste-1.txt');
  assert.equal(
    fileRef('/Users/you/Library/Application Support/dev.bazil.observatory/pastes/a/paste-1.txt'),
    '@"/Users/you/Library/Application Support/dev.bazil.observatory/pastes/a/paste-1.txt"',
  );
  assert.equal(fileRef('/tmp/me@home/p.txt'), '@"/tmp/me@home/p.txt"');
  assert.equal(fileRef('/tmp/say "hi"/p.txt'), "@'/tmp/say \"hi\"/p.txt'");
});

test('a reply carries its pastes after what you wrote', () => {
  const p = (path) => ({ id: path, path, lines: 500, chars: 9000 });
  assert.equal(withPastes('look at this log', [p('/tmp/a.txt')]), 'look at this log\n\n@/tmp/a.txt');
  assert.equal(withPastes('', [p('/tmp/a.txt'), p('/tmp/b.txt')]), '@/tmp/a.txt\n@/tmp/b.txt');
  assert.equal(withPastes('just this', []), 'just this');
});

test('a reply waits for a paste still saving, and refuses one that was lost', () => {
  const saved = { id: 'a', path: '/tmp/a.txt', lines: 3, chars: 30 };
  assert.equal(pastesBlock([saved]), null);
  assert.equal(pastesBlock([saved, { id: 'b', path: null, lines: 1, chars: 5 }]), 'Saving pasted text…');
  assert.equal(pastesBlock([{ ...saved, missing: true }]), MISSING);
  assert.equal(MISSING, "This paste wasn't saved. Paste it again or remove it.");
});

test('a chip says how long the paste is', () => {
  assert.equal(pasteLabel({ id: 'a', path: '/tmp/a', lines: 500, chars: 1 }), 'Pasted text · 500 lines');
  assert.equal(pasteLabel({ id: 'a', path: '/tmp/a', lines: 1, chars: 1 }), 'Pasted text · 1 line');
  assert.equal(pasteLabel({ id: 'a', path: '/tmp/a', lines: 12000, chars: 1 }), 'Pasted text · 12,000 lines');
  assert.equal(pasteLabel({ id: 'a', path: null, lines: 1, chars: 1 }), 'Saving pasted text…');
  assert.equal(pasteLabel({ id: 'a', path: '/tmp/a', lines: 1, chars: 1, missing: true }), 'Paste not saved');
});

test("a thread's chips are kept on this device, and one still saving comes back as not saved", () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  keepPastes('t1', [
    { id: 'a', path: '/tmp/a.txt', lines: 3, chars: 30 },
    { id: 'b', path: null, lines: 9, chars: 90 },
  ]);
  const written = JSON.parse(mem.get('observatory.pastes'));
  assert.deepEqual(written.t1.map((p) => p.id), ['a'], 'one still saving is not written');
  keepPastes('t1', []);
  assert.equal(mem.has('observatory.pastes'), false);
  mem.set('observatory.pastes', JSON.stringify({ t2: [{ id: 'c', path: null, lines: 1, chars: 1 }, { id: 'd', path: '/tmp/d', lines: 1, chars: 1 }] }));
  assert.deepEqual(pastesFor('t2'), [
    { id: 'c', path: null, lines: 1, chars: 1, missing: true },
    { id: 'd', path: '/tmp/d', lines: 1, chars: 1 },
  ]);
  delete globalThis.localStorage;
});
