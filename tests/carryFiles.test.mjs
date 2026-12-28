import test from 'node:test';
import assert from 'node:assert/strict';
import { carried, fileName, fromHere, namesHere } from '../src/nebula/carryFiles.ts';
import { pastedFiles } from '../src/nebula/pastedFiles.ts';

test('a task going to another machine takes the files attached here, and names the copies', async () => {
  fromHere(['/Users/me/My brief.pdf', '/Users/me/a.png']);
  const sent = [];
  const out = await carried("Build '/Users/me/My brief.pdf' like /Users/me/a.png and /Users/me/a.png.bak", 'pc', async (p) => {
    sent.push(p);
    return `/tmp/up/${sent.length} x.y`;
  });
  assert.deepEqual(sent, ['/Users/me/My brief.pdf', '/Users/me/a.png']);
  assert.equal(out, "Build '/tmp/up/1 x.y' like '/tmp/up/2 x.y' and /Users/me/a.png.bak");
});

test('a path that was only typed is left alone', async () => {
  assert.equal(namesHere('read /etc/hosts'), false);
  assert.equal(await carried('read /etc/hosts', 'pc', () => assert.fail('it was sent')), 'read /etc/hosts');
});

test("a file that can't be copied stops the task and says which", async () => {
  fromHere(['/Users/me/clip.mov']);
  await assert.rejects(
    carried('see /Users/me/clip.mov', 'pc', async () => {
      throw new Error("it's over 1 GB");
    }),
    { message: "Couldn't copy clip.mov to pc: it's over 1 GB" },
  );
});

test("a file's name, and a folder's", () => {
  assert.equal(fileName('/a/b.pdf'), 'b.pdf');
  assert.equal(fileName('/a/src/'), 'src/');
});

test('a paste is of files only when it has no words of its own', () => {
  const shot = [{ name: 'image.png' }];
  assert.deepEqual(pastedFiles(shot, ''), shot);
  // Cells copied from a spreadsheet, with a picture of them.
  assert.deepEqual(pastedFiles(shot, 'Total\t42'), []);
  const two = [{ name: 'a.pdf' }, { name: 'b c.md' }];
  assert.deepEqual(pastedFiles(two, 'a.pdf\rb c.md'), two);
  assert.deepEqual(pastedFiles([], 'words'), []);
});
