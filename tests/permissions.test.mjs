import test from 'node:test';
import assert from 'node:assert/strict';
import { addedCard, decisionWords, ownStricter, permissionSync, permissionWords, switchedToDefault } from '../src/nebula/permissions.ts';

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

test('an Ask me project inside a Run free folder is handed over as Ask me, and a lookalike name is not inside', () => {
  const nested = { shop: { repo_path: '/me/work/shop' }, shop2: { repo_path: '/me/work2' }, blog: { repo_path: '/me/blog' } };
  const cards = { 'folder:/me/work': card({ permissions: 'free', isHome: true }), shop: card({ permissions: 'ask' }), shop2: card({ permissions: 'ask' }), blog: card() };
  assert.deepEqual(permissionSync(cards, nested, null).projects, [
    { root: '/me/work', level: 'free' },
    { root: '/me/work/shop', level: 'ask' },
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

test('a project added with Run free picked, the default at Ask me, has it as its own', () => {
  const added = addedCard(null, card(), 'free');
  assert.equal(added.permissions, 'free');
  assert.equal(permissionWords(added, 'ask'), 'Run free · this project');
  assert.deepEqual(permissionSync({ p1: added }, projects, null, 'ask').projects, [{ root: '/code/shop', level: 'free' }]);
  // Added again over a card it already had: the card's other fields stay.
  const again = addedCard(card({ description: 'The shop', permissions: 'review' }), card(), 'ask');
  assert.equal(again.description, 'The shop');
  assert.equal(permissionWords(again, 'free'), 'Ask me · this project');
});

test('the default going to Run free switches projects that set Ask me on their own when ticked, and keeps them when not', () => {
  const cards = { p1: card({ permissions: 'ask' }), p2: card({ permissions: 'ask' }), p3: card({ permissions: 'free' }), 'folder:/Users/me/home': card({ isHome: true, permissions: 'review' }) };
  const named = [{ id: 'p1', name: 'shop' }, { id: 'p2', name: 'blog' }, { id: 'p3', name: 'api' }];
  const own = ownStricter(cards, named);
  assert.deepEqual(own, [
    { key: 'p1', name: 'shop', level: 'ask' },
    { key: 'p2', name: 'blog', level: 'ask' },
    { key: 'folder:/Users/me/home', name: "Home's folder", level: 'review' },
  ]);

  const on = { ...cards, ...switchedToDefault(cards, own, true) };
  assert.equal(permissionWords(on.p1, 'free'), 'Run free · default');
  assert.equal(permissionWords(on.p2, 'free'), 'Run free · default');
  assert.equal(on.p1.description, '');
  assert.deepEqual(permissionSync(on, projects, null, 'free').projects, [
    { root: '/Users/me/home', level: 'free' },
    { root: '/code/api', level: 'free' },
    { root: '/code/blog', level: 'free' },
    { root: '/code/shop', level: 'free' },
  ]);

  const off = { ...cards, ...switchedToDefault(cards, own, false) };
  assert.equal(permissionWords(off.p1, 'free'), 'Ask me · this project');
  assert.equal(permissionWords(off.p2, 'free'), 'Ask me · this project');
  assert.deepEqual(permissionSync(off, projects, null, 'free').projects, [
    { root: '/Users/me/home', level: 'review' },
    { root: '/code/api', level: 'free' },
  ]);
});

test('the lead that decides deletes is handed over only for a project on Reviewer approves', () => {
  const on = { leadDecides: 'lead-9' };
  const cards = { p1: card({ permissions: 'review', ...on }), p2: card({ permissions: 'free', ...on }), p3: card({ permissions: 'ask', ...on }) };
  assert.deepEqual(permissionSync(cards, projects, null).projects, [
    { root: '/code/blog', level: 'free' },
    { root: '/code/shop', level: 'review', lead: 'lead-9' },
  ]);
  // Off until it's turned on: every card saved before it existed.
  assert.deepEqual(permissionSync({ p1: card({ permissions: 'review', lead: { agentId: 'lead-9', model: '', notes: '' } }) }, projects, null).projects, [{ root: '/code/shop', level: 'review' }]);
});

test("the lead's decisions say they're the lead's, and why it couldn't give one", () => {
  const d = { at: 1, project: '/a', cwd: '/a', agent: 'a', session: 's', tool: 'Bash', call: 'rm -rf src/old', verdict: 'deny', by: 'lead', lead: 'lead-9', reason: 'not committed', ms: 9800 };
  assert.deepEqual(decisionWords(d), { verdict: 'Refused', why: 'Lead: not committed (9.8 s)' });
  assert.deepEqual(decisionWords({ ...d, verdict: 'ask', by: 'lead-failed', reason: 'the lead is busy', ms: 0 }), { verdict: 'Asked you', why: "The lead couldn't decide: the lead is busy" });
  assert.equal(decisionWords({ ...d, verdict: 'ask', by: 'rule', reason: "not a lead's: .env looks like a key or sign-in", ms: 0 }).why, "Yours, not the lead's: .env looks like a key or sign-in");
});
