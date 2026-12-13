import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionWords, permissionSync } from '../src/nebula/permissions.ts';

const card = (over = {}) => ({ description: '', skills: [], skillNotes: {}, taskKinds: [], policy: 'isolated', concurrency: 1, isHome: false, homeFolder: null, schedulingInstruction: '', pushAfterTurn: false, ...over });
const projects = { p1: { repo_path: '/code/shop' }, p2: { repo_path: '/code/blog' }, p3: { repo_path: '/code/api' } };

test('only Run free projects are handed over, by their main checkout, sorted', () => {
  const cards = { p1: card({ permissions: 'free' }), p2: card(), p3: card({ permissions: 'free' }) };
  assert.deepEqual(permissionSync(cards, projects, null), {
    projects: [{ root: '/code/api', level: 'free' }, { root: '/code/shop', level: 'free' }],
    skip: [],
  });
});

test('a plain folder that is Home goes by its path; a card with no project is skipped', () => {
  const cards = { 'folder:/Users/me/home': card({ permissions: 'free', isHome: true }), gone: card({ permissions: 'free' }) };
  assert.deepEqual(permissionSync(cards, projects, null).projects, [{ root: '/Users/me/home', level: 'free' }]);
});

test('the default in Settings reaches every project without its own level, with a card or not', () => {
  const cards = { p1: card({ permissions: 'ask' }), p2: card() };
  assert.deepEqual(permissionSync(cards, projects, null, 'review').projects, [
    { root: '/code/api', level: 'review' },
    { root: '/code/blog', level: 'review' },
  ]);
  // Home's plain folder follows it too; a project's own Run free stays.
  const home = { 'folder:/Users/me/home': card({ isHome: true }), p3: card({ permissions: 'free' }) };
  assert.deepEqual(permissionSync(home, projects, null, 'review').projects, [
    { root: '/Users/me/home', level: 'review' },
    { root: '/code/api', level: 'free' },
    { root: '/code/blog', level: 'review' },
    { root: '/code/shop', level: 'review' },
  ]);
  // Left at Ask, nothing is handed over for the cards that set nothing.
  assert.deepEqual(permissionSync({ p2: card() }, projects, null, undefined).projects, []);
});

test('leads, the top lead among them, are left to their own guard', () => {
  const cards = { p1: card({ permissions: 'free', lead: { agentId: 'lead-a', model: '', notes: '' } }) };
  assert.deepEqual(permissionSync(cards, projects, { agentId: 'top' }).skip, ['lead-a', 'top']);
});

test('nothing on Run free hands over no projects, which takes the hook out', () => {
  assert.deepEqual(permissionSync({ p1: card() }, projects, null).projects, []);
});

test('Reviewer approves projects are handed over beside Run free ones, by level', () => {
  const cards = { p1: card({ permissions: 'review' }), p2: card({ permissions: 'free' }), p3: card() };
  assert.deepEqual(permissionSync(cards, projects, null).projects, [
    { root: '/code/blog', level: 'free' },
    { root: '/code/shop', level: 'review' },
  ]);
});

test('two cards on one folder hand over the stricter level, whichever comes first', () => {
  const both = (a, b) => permissionSync({ p1: card({ permissions: a }), 'folder:/code/shop': card({ permissions: b, isHome: true }) }, projects, null).projects;
  assert.deepEqual(both('free', 'review'), [{ root: '/code/shop', level: 'review' }]);
  assert.deepEqual(both('review', 'free'), [{ root: '/code/shop', level: 'review' }]);
});

test("the reviewer's decisions read as what happened and why, with time and cost", () => {
  const d = { at: 0, project: '/code/shop', cwd: '/code/shop', agent: 'a', session: 's', tool: 'Bash', call: 'npm test', verdict: 'allow', by: 'judge', reason: 'runs the tests', ms: 4200, cost_usd: 0.0213 };
  assert.deepEqual(decisionWords(d), { verdict: 'Allowed', why: 'runs the tests (4.2 s, $0.021)' });
  assert.deepEqual(decisionWords({ ...d, verdict: 'ask', by: 'rule', reason: 'force-pushes main', ms: 0, cost_usd: undefined }), { verdict: 'Asked you', why: 'Off limits: force-pushes main' });
  assert.deepEqual(decisionWords({ ...d, verdict: 'ask', by: 'timeout', ms: 60000, cost_usd: undefined }), { verdict: 'Asked you', why: 'The judge was too slow (60.0 s)' });
  assert.deepEqual(decisionWords({ ...d, verdict: 'deny', reason: 'unrelated' }).verdict, 'Refused');
});
