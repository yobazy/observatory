import test from 'node:test';
import assert from 'node:assert/strict';
import { browseEntries, cloneSource, folderCandidates, freeFolderName, nameProblem, relativeTo, startMachine, tildify } from '../src/nebula/addSource.ts';

test('a git URL in each of its forms clones into a folder named for the repo', () => {
  const cases = [
    ['https://github.com/acme/shop', { url: 'https://github.com/acme/shop', name: 'shop', owner: 'acme' }],
    ['https://github.com/acme/shop.git', { url: 'https://github.com/acme/shop.git', name: 'shop', owner: 'acme' }],
    ['  https://github.com/acme/shop/  ', { url: 'https://github.com/acme/shop/', name: 'shop', owner: 'acme' }],
    ['git@github.com:acme/shop.git', { url: 'git@github.com:acme/shop.git', name: 'shop', owner: 'acme' }],
    ['ssh://git@pc:2222/srv/git/tools.git', { url: 'ssh://git@pc:2222/srv/git/tools.git', name: 'tools', owner: 'git' }],
    ['acme/shop', { url: 'https://github.com/acme/shop.git', name: 'shop', owner: 'acme' }],
    ['acme/shop.git', { url: 'https://github.com/acme/shop.git', name: 'shop', owner: 'acme' }],
    ['/data/repos/shop.git', { url: '/data/repos/shop.git', name: 'shop', owner: 'repos' }],
    ['file:///srv/shop.git', { url: 'file:///srv/shop.git', name: 'shop', owner: 'srv' }],
  ];
  for (const [input, want] of cases) assert.deepEqual(cloneSource(input), want, input);
});

test('junk and URLs without a repo name are refused with a reason', () => {
  assert.deepEqual(cloneSource('   '), { error: 'Paste a git URL, or owner/repo for GitHub.' });
  const junk = "That doesn't look like a git URL. Try https://…, git@host:owner/repo, or owner/repo for GitHub.";
  for (const input of ['shop', 'hello world', '--upload-pack=x', 'acme/shop/extra', 'ftp://example.com/x.git', 'git@github.com:'])
    assert.deepEqual(cloneSource(input), { error: junk }, input);
  for (const input of ['https://github.com/', 'https://github.com/acme/..', 'git@github.com:acme/.git'])
    assert.deepEqual(cloneSource(input), { error: "There's no repository name in that URL." }, input);
  assert.deepEqual(cloneSource('acme/..'), { error: "There's no repository name in that." });
});

test('with the repo folder taken, the suggested name is repo-owner, then repo-2', async () => {
  const holding = (...names) => (n) => !names.includes(n);
  assert.equal(await freeFolderName('shop', 'acme', holding()), 'shop');
  assert.equal(await freeFolderName('shop', 'acme', holding('shop')), 'shop-acme');
  assert.equal(await freeFolderName('shop', 'acme', holding('shop', 'shop-acme')), 'shop-2');
  assert.equal(await freeFolderName('shop', null, holding('shop', 'shop-2')), 'shop-3');
  assert.deepEqual(folderCandidates('shop', 'shop', 3), ['shop', 'shop-2', 'shop-3']);
});

test("a new project's name is a name, not a path", () => {
  assert.equal(nameProblem('my-project'), null);
  assert.equal(nameProblem(' '), 'Give it a name.');
  assert.equal(nameProblem('a/b'), 'A name, not a path: no slashes.');
  assert.equal(nameProblem('..'), ".. isn't a folder name.");
  assert.equal(nameProblem('.'), ". isn't a folder name.");
});

test('paths show with the home folder as ~ and repos relative to the folder scanned', () => {
  assert.equal(tildify('/Users/me/Programming/shop', '/Users/me'), '~/Programming/shop');
  assert.equal(tildify('/Users/me', '/Users/me/'), '~');
  assert.equal(tildify('/Users/meg/x', '/Users/me'), '/Users/meg/x');
  assert.equal(tildify('/srv/x', null), '/srv/x');
  assert.equal(relativeTo('/w/clients/', '/w/clients/acme/shop'), 'acme/shop');
});

test('the add dialog starts on the machine asked for, else the last one picked while it can be reached', () => {
  assert.equal(startMachine('pc', null, ['pc']), 'pc');
  assert.equal(startMachine(null, 'pc', ['pc']), null);
  assert.equal(startMachine(undefined, 'pc', ['pc']), 'pc');
  assert.equal(startMachine(undefined, 'pc', []), null);
  assert.equal(startMachine(undefined, null, ['pc']), null);
});

test('Browse folder is one entry with only this Mac, and one per reachable machine otherwise', () => {
  assert.deepEqual(browseEntries([], 'This Mac'), [{ label: 'Browse folder…', machine: null }]);
  assert.deepEqual(browseEntries(['pc'], 'This Mac'), [
    { label: 'Browse folder on This Mac…', machine: null },
    { label: 'Browse folder on pc…', machine: 'pc' },
  ]);
});
