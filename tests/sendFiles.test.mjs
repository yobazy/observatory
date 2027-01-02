import test from 'node:test';
import assert from 'node:assert/strict';
import { copyOver, copyingBlock, copyingFor, dropCopying, failedWords, onCopying, whileAttaching } from '../src/nebula/sendFiles.ts';

test('dropped files are copied in order, and the reply waits for them', async () => {
  const landed = [];
  const waits = [];
  const done = copyOver('t1', 'linux', ['/m/a.png', '/m/b.png'], async (p) => (waits.push(copyingBlock('t1')), p.replace('/m/', '/up/')), (p) => landed.push(p));
  assert.deepEqual(copyingFor('t1').map((c) => c.name), ['a.png', 'b.png']);
  assert.deepEqual(await done, []);
  assert.deepEqual(landed, ['/up/a.png', '/up/b.png']);
  assert.deepEqual(waits, ["Still copying 2 files to linux. Send once it's there.", "Still copying b.png to linux. Send once it's there."]);
  assert.equal(copyingBlock('t1'), null);
  assert.equal(copyingFor('t1'), copyingFor('t2'));
});

test('one that fails says why, and the rest still go', async () => {
  const landed = [];
  const failed = await copyOver('t1', 'linux', ['/m/dir', '/m/b.png'], async (p) => (p === '/m/dir' ? Promise.reject("it's a folder") : p), (p) => landed.push(p));
  assert.deepEqual(failed, [{ name: 'dir', why: "it's a folder" }]);
  assert.deepEqual(landed, ['/m/b.png']);
  assert.equal(copyingFor('t1').length, 0);
});

test("one taken out while it's copied isn't added, and one not begun isn't sent", async () => {
  const landed = [];
  const asked = [];
  let heard = 0;
  const off = onCopying(() => heard++);
  const failed = await copyOver('t1', 'linux', ['/m/a.png', '/m/b.png', '/m/c.png'], async (p) => {
    asked.push(p);
    for (const c of copyingFor('t1').slice(0, 2)) if (p === '/m/a.png') dropCopying('t1', c.id);
    return p;
  }, (p) => landed.push(p));
  off();
  assert.deepEqual([asked, landed, failed], [['/m/a.png', '/m/c.png'], ['/m/c.png'], []]);
  assert.ok(heard > 0);
});

test('what could not be copied is said by name, with why', () => {
  assert.equal(failedWords([], 'linux'), null);
  assert.equal(failedWords([{ name: 'dir', why: "it's a folder" }], 'linux'), "Couldn't copy dir to linux: it's a folder.");
  assert.equal(failedWords([{ name: 'a', why: 'No answer.' }, { name: 'b', why: 'No answer.' }], 'linux'), "Couldn't copy a, b to linux: No answer.");
  assert.equal(failedWords([{ name: 'a', why: "it's a folder" }, { name: 'b', why: "it's over 1 GB" }], 'linux'), "Couldn't copy 2 files to linux: a (it's a folder), b (it's over 1 GB).");
});

test('concurrent saves hold just their own reply, including when one fails', async () => {
  const first = Promise.withResolvers();
  const a = whileAttaching('a', () => first.promise);
  await assert.rejects(whileAttaching('a', async () => { throw new Error('failed'); }), /failed/);
  assert.match(copyingBlock('a'), /attaching/);
  assert.equal(copyingBlock('b'), null);
  first.resolve();
  await a;
  assert.equal(copyingBlock('a'), null);
});
