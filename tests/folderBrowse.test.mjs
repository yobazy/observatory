import test from 'node:test';
import assert from 'node:assert/strict';
import { childPath, crumbs, enterField, folderName, matchFolders, parentPath, quickPlaces, typedFilter, typedPath } from '../src/nebula/folderBrowse.ts';

const HOME = '/home/dev';

test('a folder in the home folder shows as crumbs from ~', () => {
  assert.deepEqual(crumbs('/home/dev/Programming/observatory', HOME), [
    { label: '~', path: '/home/dev' },
    { label: 'Programming', path: '/home/dev/Programming' },
    { label: 'observatory', path: '/home/dev/Programming/observatory' },
  ]);
  assert.deepEqual(crumbs('/home/dev/', HOME), [{ label: '~', path: '/home/dev' }]);
});

test('a folder outside home, or beside it, shows as crumbs from /', () => {
  assert.deepEqual(crumbs('/data/repos', HOME), [
    { label: '/', path: '/' },
    { label: 'data', path: '/data' },
    { label: 'repos', path: '/data/repos' },
  ]);
  assert.deepEqual(crumbs('/home/devops', HOME), [
    { label: '/', path: '/' },
    { label: 'home', path: '/home' },
    { label: 'devops', path: '/home/devops' },
  ]);
  assert.deepEqual(crumbs('/', HOME), [{ label: '/', path: '/' }]);
  assert.deepEqual(crumbs('/home/dev/x', null).map((c) => c.label), ['/', 'home', 'dev', 'x']);
});

test('a folder is named by its last part, home as ~ and the root as /', () => {
  assert.equal(folderName('/home/dev/Programming/observatory/', HOME), 'observatory');
  assert.equal(folderName('/home/dev', HOME), '~');
  assert.equal(folderName('/', HOME), '/');
  assert.equal(childPath('/', 'srv'), '/srv');
  assert.equal(childPath('/home/dev/', 'Programming'), '/home/dev/Programming');
});

test('a typed path reads ~ as home and a bare name as inside the folder you are in', () => {
  assert.equal(typedPath('~/Programming/', HOME, '/srv'), '/home/dev/Programming');
  assert.equal(typedPath(' ~ ', HOME, '/srv'), '/home/dev');
  assert.equal(typedPath('/data/repos', HOME, '/srv'), '/data/repos');
  assert.equal(typedPath('observatory', HOME, '/home/dev/Programming'), '/home/dev/Programming/observatory');
  assert.equal(typedPath('', HOME, '/srv'), '/srv');
  // Without a home folder known, ~ stays as typed, never under the folder you're in.
  assert.equal(typedPath('~/x', null, null), '~/x');
  assert.equal(typedPath('~/x/', null, '/srv'), '~/x');
  assert.equal(typedPath('~', null, '/srv'), '~');
});

test("a folder that can't be listed falls back up through its parents to the root", () => {
  assert.equal(parentPath('/home/dev/Programming/gone/'), '/home/dev/Programming');
  assert.equal(parentPath('/home'), '/');
  assert.equal(parentPath('/'), null);
  assert.equal(parentPath('~/x'), null);
});

test('the places to jump to are home, ~/Programming when there is one, and the projects folder once', () => {
  const home = { path: HOME, parent: '/home', folders: ['Documents', 'Programming'], repo: false };
  assert.deepEqual(quickPlaces(home), [
    { label: 'Home', path: '/home/dev' },
    { label: 'Programming', path: '/home/dev/Programming' },
  ]);
  assert.deepEqual(quickPlaces(home, '/home/dev/Programming/'), quickPlaces(home));
  assert.deepEqual(quickPlaces(home, '/data/code'), [...quickPlaces(home), { label: 'code', path: '/data/code' }]);
  assert.deepEqual(quickPlaces({ ...home, folders: ['Documents'] }, HOME), [{ label: 'Home', path: '/home/dev' }]);
  assert.deepEqual(quickPlaces(null, '/data/code'), []);
});

test("the field's text filters the folder you are in, and a path lists its folder and filters by what follows", () => {
  assert.deepEqual(typedFilter(' hav ', HOME), { dir: null, filter: 'hav' });
  assert.deepEqual(typedFilter('/data/repos/hav', HOME), { dir: '/data/repos', filter: 'hav' });
  assert.deepEqual(typedFilter('/data/repos/', HOME), { dir: '/data/repos', filter: '' });
  assert.deepEqual(typedFilter('/da', HOME), { dir: '/', filter: 'da' });
  assert.deepEqual(typedFilter('~', HOME), { dir: '/home/dev', filter: '' });
  assert.deepEqual(typedFilter('~/Prog', HOME), { dir: '/home/dev', filter: 'Prog' });
  // A name with a slash in it isn't a path from / or ~: it only filters.
  assert.deepEqual(typedFilter('a/b', HOME), { dir: null, filter: 'a/b' });
  assert.deepEqual(typedFilter('', HOME), { dir: null, filter: '' });
});

test('folders match a filter in any case, those that start with it first', () => {
  const folders = ['ad-manager', 'haven', 'Haven-site', 'old-haven', 'observatory'];
  assert.deepEqual(matchFolders(folders, 'HAV'), ['haven', 'Haven-site', 'old-haven']);
  assert.deepEqual(matchFolders(folders, ' '), folders);
  assert.deepEqual(matchFolders(folders, 'zzz'), []);
});

test('Enter on a pasted path opens it with all its folders, not the ones matching its own name', () => {
  // Pasted over the home folder, before /data/repos has been listed.
  const here = { path: HOME, parent: '/home', folders: ['Programming'], repo: false };
  const to = enterField('/data/repos/haven', HOME, here);
  assert.deepEqual(to, { open: '/data/repos/haven', field: '/data/repos/haven/' });
  const left = typedFilter(to.field, HOME);
  assert.deepEqual(left, { dir: to.open, filter: '' });
  assert.deepEqual(matchFolders(['src', 'docs', 'haven-assets'], left.filter), ['src', 'docs', 'haven-assets']);
  // Before anything is listed, and with ~ or a / at the end.
  assert.deepEqual(enterField(' /srv/ ', null, null), { open: '/srv', field: '/srv/' });
  assert.deepEqual(enterField('~', HOME, here), { open: HOME, field: '~/' });
  assert.deepEqual(enterField('/', HOME, here), { open: '/', field: '/' });
});

test('Enter opens the first folder that matches and empties the field; a filter nothing matches stays', () => {
  const here = { path: '/data/repos', parent: '/data', folders: ['my-haven', 'haven'], repo: false };
  assert.deepEqual(enterField('hav', HOME, here), { open: '/data/repos/haven', field: '' });
  assert.deepEqual(enterField('/data/repos/hav', HOME, here), { open: '/data/repos/haven', field: '' });
  assert.equal(enterField('zzz', HOME, here), null);
  assert.equal(enterField('  ', HOME, here), null);
});
