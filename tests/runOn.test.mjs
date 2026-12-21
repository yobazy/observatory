import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneFrom,
  cloneFolder,
  defaultMachine,
  folderName,
  projectOn,
  pushHintSeen,
  rememberMachine,
  runOnChoices,
  originLabel,
  suggestPush,
} from '../src/nebula/runOn.ts';

const project = (id, repo_path, sort_order = 0) => ({ id, name: repo_path.split('/').pop(), repo_path, sort_order });
const link = (state) => ({ url: 'https://pc.example.ts.net:7443', state, since: null, reason: null, loaded: true });

// shop is on both machines, blog only on this Mac, render only on pc.
function known(pcState = 'connected') {
  return {
    projects: {
      p1: project('p1', '/Users/dev/code/shop'),
      p2: project('p2', '/Users/dev/code/blog'),
      q1: project('q1', '/home/dev/code/Shop/'),
      q2: project('q2', '/home/dev/code/render'),
    },
    machineOf: { q1: 'pc', q2: 'pc' },
    hubs: { pc: link(pcState) },
  };
}

test('a project on both machines is its own on this Mac and its twin on pc', () => {
  const s = known();
  assert.equal(projectOn(s, 'p1', null), 'p1');
  assert.equal(projectOn(s, 'p1', 'pc'), 'q1');
  assert.equal(projectOn(s, 'p2', 'pc'), null);
  assert.equal(projectOn(s, 'q2', 'pc'), 'q2');
  assert.equal(projectOn(s, 'q2', null), null);
  assert.equal(projectOn(s, 'gone', null), null);
});

test("a project whose folder has another name on pc is found there by its GitHub repo, a same-named folder first", () => {
  const s = known();
  s.projects.p3 = project('p3', '/Users/dev/code/nebula-desktop');
  s.projects.q3 = project('q3', '/home/dev/code/observatory');
  s.machineOf.q3 = 'pc';
  assert.equal(projectOn(s, 'p3', 'pc'), null);
  s.repoOf = { p3: 'yobazy/observatory', q3: 'yobazy/observatory', p1: 'me/shop', q2: 'me/shop' };
  assert.equal(projectOn(s, 'p3', 'pc'), 'q3');
  assert.equal(projectOn(s, 'q3', null), 'p3');
  // q1's folder is called shop, as p1's is: it wins over q2, the same repo by gh.
  assert.equal(projectOn(s, 'p1', 'pc'), 'q1');
});

test('the choices are this Mac first, then each machine, ready while its connection is up', () => {
  const choices = runOnChoices(known('unreachable'), 'p1', ['pc']);
  assert.deepEqual(choices, [
    { machine: null, label: 'This Mac', ready: true, projectId: 'p1' },
    { machine: 'pc', label: 'pc', ready: false, projectId: 'q1' },
  ]);
  assert.equal(runOnChoices(known('connecting'), 'p1', ['pc'])[1].ready, false);
  assert.equal(runOnChoices(known(), 'p1', ['pc'])[1].ready, true);
});

const at = (s, listed) => runOnChoices(s, listed, ['pc']);

test('with nothing remembered or set, new tasks go to pc when it is connected and has the project', () => {
  assert.deepEqual(defaultMachine({}, '/Users/dev/code/shop', at(known(), 'p1')), { machine: 'pc', wanted: null });
  // Not set up on pc: this Mac, and nothing to say about pc.
  assert.deepEqual(defaultMachine({}, '/Users/dev/code/blog', at(known(), 'p2')), { machine: null, wanted: null });
  // pc lost: this Mac, and the note says pc was meant.
  assert.deepEqual(defaultMachine({}, '/Users/dev/code/shop', at(known('unreachable'), 'p1')), { machine: null, wanted: 'pc' });
  // Only on pc, and pc lost: still pc's (the picker shows it can't start).
  assert.deepEqual(defaultMachine({}, '/home/dev/code/render', at(known('unreachable'), 'q2')), { machine: 'pc', wanted: null });
});

test('no other machine set up: this Mac', () => {
  const s = { ...known(), hubs: {} };
  assert.deepEqual(defaultMachine({}, '/Users/dev/code/shop', runOnChoices(s, 'p1', [])), { machine: null, wanted: null });
});

test('the machine a project last ran on comes before the setting', () => {
  const prefs = { lastMachine: { shop: 'here' }, newTasksRunOn: 'pc' };
  assert.equal(defaultMachine(prefs, '/Users/dev/code/shop', at(known(), 'p1')).machine, null);
  // Remembered by folder name, so pc's twin path finds it too.
  assert.equal(defaultMachine({ lastMachine: { shop: 'pc' }, newTasksRunOn: 'here' }, '/home/dev/code/Shop', at(known(), 'p1')).machine, 'pc');
  // Remembered pc, but pc is lost: the setting (this Mac) decides, and says pc was meant.
  assert.deepEqual(
    defaultMachine({ lastMachine: { shop: 'pc' }, newTasksRunOn: 'here' }, '/Users/dev/code/shop', at(known('unreachable'), 'p1')),
    { machine: null, wanted: 'pc' },
  );
  // A machine no longer set up is passed over.
  assert.equal(defaultMachine({ lastMachine: { shop: 'studio' } }, '/Users/dev/code/shop', at(known(), 'p1')).machine, 'pc');
});

test('"New tasks run on" this Mac keeps them here; a named machine is used when it has the project', () => {
  assert.equal(defaultMachine({ newTasksRunOn: 'here' }, '/Users/dev/code/shop', at(known(), 'p1')).machine, null);
  assert.equal(defaultMachine({ newTasksRunOn: 'pc' }, '/Users/dev/code/shop', at(known(), 'p1')).machine, 'pc');
  // This Mac, for a project only pc has: pc.
  assert.equal(defaultMachine({ newTasksRunOn: 'here' }, '/home/dev/code/render', at(known(), 'q2')).machine, 'pc');
});

test('remembering where a task ran writes the folder name, and nothing when it is already so', () => {
  assert.deepEqual(rememberMachine({}, '/Users/dev/code/Shop', 'pc'), { lastMachine: { shop: 'pc' } });
  assert.deepEqual(rememberMachine({ lastMachine: { blog: 'pc' } }, '/Users/dev/code/shop', null), { lastMachine: { blog: 'pc', shop: 'here' } });
  assert.equal(rememberMachine({ lastMachine: { shop: 'pc' } }, '/Users/dev/code/shop', 'pc'), null);
});

test('a clone goes beside most of that machine\'s projects, else in its home folder', () => {
  assert.equal(cloneFolder(['/home/dev/code/a', '/home/dev/code/b', '/srv/x'], '/home/dev', 'shop'), '/home/dev/code/shop');
  assert.equal(cloneFolder([], '/home/dev/', 'shop'), '/home/dev/shop');
  assert.equal(cloneFolder([], null, 'shop'), null);
  assert.equal(folderName('/Users/dev/code/My Shop/'), 'My Shop');
});

test('a project is cloned from its origin when that is an address, and from nothing when it is a folder', () => {
  assert.equal(cloneFrom('git@github.com:acme/shop.git'), 'git@github.com:acme/shop.git');
  assert.equal(cloneFrom('https://github.com/acme/shop'), 'https://github.com/acme/shop');
  assert.equal(cloneFrom('ssh://git@pc:2222/srv/shop.git'), 'ssh://git@pc:2222/srv/shop.git');
  assert.equal(cloneFrom(null), null);
  assert.equal(cloneFrom(''), null);
  assert.equal(cloneFrom('/srv/mirror/shop.git'), null);
  assert.equal(cloneFrom('../shop'), null);
  assert.equal(cloneFrom('file:///srv/shop.git'), null);
  assert.equal(cloneFrom('C:\\code\\shop'), null);
  assert.equal(cloneFrom('--upload-pack=x'), null);
  assert.equal(originLabel('git@github.com:acme/shop.git'), 'github.com/acme/shop');
  assert.equal(originLabel('https://github.com/acme/shop.git'), 'github.com/acme/shop');
  assert.equal(originLabel('ssh://git@pc:2222/srv/shop.git'), 'pc:2222/srv/shop');
});

test('push after turn is suggested once, for a project on both machines with it off somewhere', () => {
  const on = { pushAfterTurn: true };
  const off = { pushAfterTurn: false };
  assert.equal(suggestPush({ p1: on, q1: off }, ['p1', 'q1'], {}, '/Users/dev/code/shop'), true);
  assert.equal(suggestPush({}, ['p1', 'q1'], {}, '/Users/dev/code/shop'), true);
  assert.equal(suggestPush({ p1: on, q1: on }, ['p1', 'q1'], {}, '/Users/dev/code/shop'), false);
  assert.equal(suggestPush({}, ['p1', null], {}, '/Users/dev/code/shop'), false);
  assert.equal(suggestPush({}, ['p1', 'q1'], { pushHintShown: ['shop'] }, '/Users/dev/code/shop'), false);
  assert.deepEqual(pushHintSeen({}, '/Users/dev/code/shop'), { pushHintShown: ['shop'] });
  assert.equal(pushHintSeen({ pushHintShown: ['shop'] }, '/Users/dev/code/shop'), null);
});
