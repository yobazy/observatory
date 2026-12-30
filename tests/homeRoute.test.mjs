import test from 'node:test';
import assert from 'node:assert/strict';
import { quickIntent, routeOf } from '../src/nebula/quickEntry.ts';
import { askedAbout, guessProject, homeRoute, listed } from '../src/nebula/homeRoute.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
/** `ago`: hours since something was asked in it. */
const P = (id, name, about = '', threads = [], ago = 1) => ({ id, name, about, threads, at: NOW - ago * HOUR });
const projects = [
  P('s', 'storefront', 'The shop: product pages, cart and checkout with Stripe', ['Fix the cart badge', 'Checkout totals are wrong'], 1),
  P('d', 'docs-site', 'Guides and the API reference', ['Search on the guides page', 'Fix a typo in the API reference'], 2),
  P('g', 'garden', 'Plant watering reminders', ['Watering schedule', 'Fix the reminder time'], 3),
  P('l', 'link-app', '', ['Login copy'], 4),
];
const targets = (over = {}) => ({ projects: projects.map(({ id, name }) => ({ id, name, key: null })), assistant: 'Assistant', fallback: 's', ...over });
const route = (text, over, picked) => homeRoute(text, targets(over), projects, picked, [], NOW);

test('a task goes to the project whose work it is, with the words that said so', () => {
  assert.deepEqual(route('the stripe checkout charges twice'), {
    to: 'project', id: 's', name: 'storefront', text: 'the stripe checkout charges twice', because: ['checkout', 'stripe'],
  });
  assert.equal(route('plant watering is off by an hour').id, 'g');
});

test("a task that could be anyone's is never started on a guess", () => {
  assert.deepEqual(route('fix the tests'), {
    to: 'pick', options: [{ id: 's', name: 'storefront' }, { id: 'd', name: 'docs-site' }, { id: 'g', name: 'garden' }],
  });
  assert.equal(route('fix the login').to, 'pick', "one thread's title isn't enough");
});

test('the likeliest is offered first, then the ones used last', () => {
  assert.deepEqual(route('fix the login').options.map((o) => o.id), ['l', 's', 'd']);
});

test('the busiest project does not win on words every project has', () => {
  const busy = P('b', 'big', '', Array.from({ length: 300 }, (_, i) => `Fix the page ${i}`), 0);
  assert.equal(guessProject('fix the page', [busy, ...projects], NOW).sure, false);
});

test('one word in common is not enough, nor is a project left alone for a month', () => {
  assert.equal(route('stripe').to, 'pick');
  const old = [P('s', 'storefront', projects[0].about, projects[0].threads, 24 * 40), ...projects.slice(1)];
  assert.deepEqual(guessProject('the stripe checkout charges twice', old, NOW), { sure: false, ids: ['s', 'd', 'g'] });
});

test("a project's name that is an everyday word elsewhere does not decide it", () => {
  const app = P('a', 'dashboard', '', ['Show the pipelines page', 'Failed pipelines on the phone', 'Pipelines rail button']);
  const list = [P('p', 'pipelines', '', ['Nightly import']), app, ...projects];
  const g = guessProject('the pipelines page is slow', list, NOW);
  assert.equal(g.sure, false);
  assert.ok(g.ids.includes('p') && g.ids.includes('a'));
  assert.equal(guessProject('the storefront is slow', list, NOW).id, 's');
});

test('a project named is where it goes; two named are yours to pick from', () => {
  assert.equal(route('add dark mode to the link app').id, 'l');
  assert.deepEqual(route('In garden, fix the checkout page'), { to: 'project', id: 'g', name: 'garden', text: 'fix the checkout page', because: [] });
  assert.deepEqual(route('make the garden header match storefront').options.map((o) => o.id), ['s', 'g', 'd']);
});

test('the only project is always the one', () => {
  assert.deepEqual(guessProject('anything', [projects[3]]), { sure: true, id: 'l', because: [] });
  assert.deepEqual(homeRoute('fix it', targets({ projects: [] }), []), { to: 'empty' });
});

test('a question goes to the assistant, work asked for as one does not', () => {
  assert.equal(route('what is waiting on me?').to, 'assistant');
  assert.equal(route('can you fix the stripe checkout').id, 's');
  assert.equal(route('1 A, 2 B').to, 'assistant');
  assert.equal(route('ask the assistant to plan my day').to, 'assistant');
});

test('a task starts whether or not the assistant can be reached', () => {
  for (const over of [{ assistant: null }, { assistant: null, away: 'pc' }]) {
    assert.equal(route('update the stripe checkout', over).id, 's');
    assert.notEqual(route('what is waiting on me?', over).to, 'project');
  }
});

test('one picked by hand wins over the words', () => {
  assert.equal(route('the stripe checkout charges twice', {}, { to: 'project', id: 'g' }).id, 'g');
  assert.equal(route('the stripe checkout charges twice', {}, { to: 'assistant' }).to, 'assistant');
  assert.equal(route('the stripe checkout charges twice', {}, { to: 'project', id: 'gone' }).id, 's');
});

test('a pasted list is a list; a task with a list in it is a task', () => {
  assert.equal(listed('- fix the cart\n- water the plants\n  twice a day'), 2);
  assert.equal(listed('1. one\n2) two\n[ ] three'), 3);
  assert.equal(listed('Fix the cart:\n- the badge\n- the total'), null);
  assert.equal(listed('- just the one'), null);
  assert.deepEqual(route('- fix the cart\n- water the plants'), { to: 'list', count: 2 });
});

test('a few projects with short histories are enough to be sure, dates and one shared word are not', () => {
  const at = Date.now() - 1_500_000;
  const p = (id, ...threads) => ({ id, name: id, about: '', threads, at });
  const few = [p('storefront', 'Cart badge count', 'Stripe checkout totals', 'Refund webhook retries'), p('docs-site', 'Guides search page'), p('billing-api', 'Invoice template, Dec 13 2026', 'Dunning retries')];
  assert.equal(guessProject('the stripe checkout totals are wrong', few).id, 'storefront');
  assert.equal(guessProject('fix the retries', few).sure, false);
  assert.equal(guessProject('what we said on dec 13 2026', few).sure, false);
});

test('the only project listed is not assumed while other machines are still loading', () => {
  const one = [{ id: 'storefront', name: 'storefront', about: '', threads: [], at: 0 }];
  assert.deepEqual(guessProject('fix the daemon reconnect', one, 0, false), { sure: false, ids: ['storefront'] });
  assert.equal(guessProject('fix the storefront header', one, 0, false).sure, true);
  assert.equal(guessProject('fix the daemon reconnect', one, 0).sure, true);
});

test('words for whoever minds the work start nothing, though they name a project', () => {
  const ps = ['storefront', 'docs'].map((id) => ({ id, name: id, about: '', threads: [], at: 0 }));
  const t = { projects: ps.map((p) => ({ id: p.id, name: p.name, key: null })), assistant: 'the assistant', fallback: null };
  const to = (s) => homeRoute(s, t, ps).to;
  for (const s of ["don't touch storefront tonight", 'merge the storefront PR', 'remember that storefront ships Friday', 'tell the storefront lead to wait']) assert.equal(to(s), 'assistant', s);
  for (const s of ["don't show the badge in storefront", 'delete the old footer in storefront', 'Remember me checkbox is broken on the storefront login', 'Note field gets cut off in storefront checkout', "Don't stop the video when the storefront tab is hidden", 'merge the two cart helpers in storefront', 'ask for a lead email on the storefront signup']) assert.equal(to(s), 'project', s);
});

test('everyday words are not a reason to pick a project', () => {
  const at = Date.now();
  const ps = [{ id: 'busy', name: 'busy', about: '', threads: ["wait, I don't see it, can you look at this one here"], at }, { id: 'quiet', name: 'quiet', about: '', threads: ['Invoice template'], at }];
  assert.equal(guessProject("wait, I don't see it here, look at that one", ps).sure, false);
});

test("asking a project's lead goes to that lead, or says there is none, and never starts a task", () => {
  const ps = ['storefront', 'link-app', 'docs'].map((id) => ({ id, name: id, about: '', threads: [], at: 0 }));
  const t = { projects: ps.map((p) => ({ id: p.id, name: p.name, key: null })), assistant: 'the assistant', lead: true, fallback: null, leads: [{ id: 'storefront', name: 'storefront', agentId: 'L1' }, { id: 'link-app', name: 'link-app', agentId: 'L2' }] };
  const go = (s) => homeRoute(s, t, ps);
  for (const s of ['Ask the storefront lead for a status', 'tell the storefront lead to wait', "ask storefront's lead what's left", 'can you ask the storefront project lead about the badge', 'check with the storefront lead'])
    assert.deepEqual(go(s), { to: 'projectLead', name: 'storefront', agentId: 'L1', text: s }, s);
  for (const s of ['open the storefront lead', "show me storefront's lead chat", 'go to the storefront lead.']) assert.deepEqual(go(s), { to: 'projectLead', name: 'storefront', agentId: 'L1', text: s, open: true }, s);
  for (const s of ['open the storefront lead form', 'open the storefront lead and fix the badge', 'show the storefront leads page']) assert.notEqual(go(s).to, 'projectLead', s);
  assert.equal(routeOf({ kind: 'assistant' }, t, 'open the storefront lead').open, true);
  assert.equal(go('message the link app lead: ship it').agentId, 'L2');
  assert.deepEqual([go('ask the docs lead for a status').to, go('ask the docs lead for a status').quiet], ['nobody', true]);
  assert.equal(go('ask the top lead for a status').to, 'lead');
  for (const s of ['tell the storefront lead designer page to load faster', 'ask for a lead email on the storefront signup', 'the storefront lead form is broken']) assert.notEqual(go(s).to, 'projectLead', s);
  // A thing of the project's called "lead …" isn't its lead, and two leads aren't one.
  for (const s of ['tell the storefront lead table to sort by date', 'ask the storefront lead and the link-app lead for a status']) assert.notEqual(go(s).to, 'projectLead', s);
  for (const s of ['so ask the storefront lead to wait', 'Hi, ask the storefront lead what is left', 'let the storefront lead know the PR is in', "tell the storefront lead I'm happy with it"]) assert.equal(go(s).agentId, 'L1', s);
  // Quick entry's commands leave it alone, whatever its threads are called.
  const world = { threads: [{ id: 't1', name: 'Lead form fix', project: 'storefront', projectId: 'storefront', branch: 'lead-form', status: 'finished', archived: false }], projects: t.projects, pages: [], settings: [] };
  for (const s of ['tell the storefront lead to wait', 'open the storefront lead', 'ask the docs lead for a status']) assert.equal(quickIntent({ text: s, target: { kind: 'assistant' } }, { ...t, world }).kind, 'none', s);
  // On a machine that's away it's said to be there, not missing.
  const off = { ...t, leads: [{ ...t.leads[0], away: 'mb' }] };
  assert.equal(homeRoute('ask the storefront lead for a status', off, ps).line, "storefront's lead is on mb, which can't be reached");
  assert.equal(routeOf({ kind: 'assistant' }, off, 'ask the storefront lead for a status').to, 'nowhere');
  // One picked by hand wins, and the other boxes agree.
  assert.equal(homeRoute('ask the storefront lead for a status', t, ps, { to: 'project', id: 'docs' }).id, 'docs');
  assert.equal(routeOf({ kind: 'assistant' }, t, 'ask the storefront lead for a status').agentId, 'L1');
  assert.equal(routeOf({ kind: 'assistant' }, t, 'ask the docs lead for a status').to, 'nowhere');
});

test('a project called by part of its name is found, in any order', () => {
  const ps = [P('u', 'systems-upgrade-life'), P('w', 'senior-software-prep-dash'), P('c', 'reps-coding-prep-app'), P('t', 'time-tracking'), P('j', 'career-ops', '', ['Apply to a senior software role', 'Senior software roles at Acme', 'Tailor the resume']), ...projects];
  const t = targets({ projects: ps.map(({ id, name }) => ({ id, name, key: null })) });
  const go = (s, picked = null) => homeRoute(s, t, ps, picked, [], NOW);
  const about = (s, picked = null) => askedAbout(s, go(s, picked), ps, picked).map((p) => p.id);
  // A question still goes to the assistant, with the project offered.
  const q = 'Okay, is our MCP connector ready in Haven (life systems project)';
  assert.equal(go(q).to, 'assistant');
  assert.deepEqual(about(q), ['u']);
  assert.deepEqual(about('is the coding prep login working?'), ['c']);
  assert.deepEqual(about("what's failing in storefront?"), ['s']);
  assert.deepEqual(about(q, { to: 'assistant' }), [], 'picked by hand');
  for (const s of ['what is waiting on me?', 'is life hard?', 'how do my systems, life and work fit?', 'should I start a new life systems project?', 'yes', "don't touch storefront tonight"]) assert.deepEqual(about(s), [], s);
  // A task starts there when it's said to be a project, else it's offered first.
  assert.deepEqual(go('fix the connector in the life systems project'), { to: 'project', id: 'u', name: 'systems-upgrade-life', text: 'fix the connector in the life systems project', because: ['life systems'] });
  assert.equal(go('In life systems, fix the connector').id, 'u');
  assert.equal(go('apply to senior software roles').to, 'pick');
  assert.equal(go('apply to senior software roles').options[0].id, 'w', 'two words another project uses too');
  // One named whole isn't also part of another; two are yours to pick from.
  assert.equal(go('fix the badge in time tracking').id, 't');
  assert.deepEqual(go('match storefront to the life systems project').options.slice(0, 2).map((o) => o.id), ['s', 'u']);
});
