// Budgets count every machine, each log once, and say which one is missing.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
const { budgets, cardsWithBudgets, holds, projectHolds } = await import('../src/nebula/budgetHold.ts');
const { budgetReport, budgeted, countedToo, notCounted, spentElsewhere, stillAdding, tellSpent, todayOf, todayWhose, toldReport } = await import('../src/nebula/budgetSpend.ts');
const { machinesTogether, whoseBudgets } = await import('../src/nebula/budgetWords.ts');
const { spentFrom } = await import('../src/nebula/leadHand.ts');

const NOW = new Date(2026, 11, 24, 15).getTime() / 1000;
const DAY = 86_400;
const b = (session, cost, over = {}) => ({ source: 'claude', session, hour: NOW - 3600, cwd: '/x', model: '', responses: 1, input: 0, output: Math.round(cost * 100), cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, recordedCost: cost, ...over });
const report = (...buckets) => ({ sources: [], files: 1, buckets });
const read = (r, over = {}) => ({ report: r, at: NOW * 1000, error: null, ...over });
const up = { state: 'connected', loaded: true };
const down = { state: 'unreachable', loaded: true };
const state = (over = {}) => ({
  prefs: { dailyBudget: 50 },
  usage: report(b('mac', 30)),
  usageElsewhere: { pc: read(report(b('pc', 25))) },
  hubs: { pc: up },
  projects: {}, worktrees: {}, agents: {}, machineOf: {},
  ...over,
});
const spent = (s) => budgets(s, NOW)[0].spent;

test("pc's agents count with this Mac's, and together they hold tasks", () => {
  const s = state();
  assert.equal(spent(s), 55);
  assert.equal(holds(s, {}, NOW).budget.kind, 'daily');
  assert.deepEqual(countedToo(s), ['pc']);
  assert.equal(budgets(state({ prefs: { weeklyBudget: 100 }, usageElsewhere: { pc: read(report(b('pc', 25, { hour: NOW - 3 * DAY }))) } }), NOW)[0].spent, 55);
});

test('a log that is on both machines counts once, by the fuller of the two', () => {
  assert.equal(spent(state({ usageElsewhere: { pc: read(report(b('mac', 30), b('pc', 5))) } })), 35);
  assert.equal(spent(state({ usageElsewhere: { pc: read(report(b('mac', 40))) } })), 40);
  // The same thread in different hours is two hours' work.
  assert.equal(spent(state({ usageElsewhere: { pc: read(report(b('mac', 4, { hour: NOW - 7200 }))) } })), 34);
  // A machine listed twice.
  const pc = read(report(b('pc', 25)));
  assert.equal(spent(state({ hubs: { pc: up, box: up }, usageElsewhere: { pc, box: pc } })), 55);
  // Two models in one hour are both the thread's; logs with no thread aren't each other's.
  assert.equal(spent(state({ usage: report(b('mac', 3, { model: 'a' }), b('mac', 4, { model: 'b' })) })), 32);
  assert.equal(spent(state({ usage: report(b('', 3)), usageElsewhere: { pc: read(report(b('', 4))) } })), 7);
});

test('a machine that was taken off the list no longer counts', () => {
  assert.equal(spent(state({ hubs: {} })), 30);
});

test("a machine that can't be reached or read is said, with since when", () => {
  const at = () => '2:05 pm';
  assert.deepEqual(notCounted(state(), at), []);
  assert.deepEqual(notCounted(state({ hubs: { pc: down }, usageElsewhere: {} }), at), ["pc can't be reached, so its agents aren't counted."]);
  assert.deepEqual(notCounted(state({ hubs: { pc: down } }), at), ["pc can't be reached, so what its agents used since 2:05 pm isn't counted."]);
  assert.deepEqual(notCounted(state({ usageElsewhere: {} }), at), ['Reading pc…']);
  assert.deepEqual(notCounted(state({ usageElsewhere: { pc: read(null, { error: 'no' }) } }), at), ["pc couldn't be read, so its agents aren't counted."]);
  assert.deepEqual(notCounted(state({ hubs: {} }), at, ['pc']), ["What agents use on pc isn't counted here."]);
  // What it had used by then still counts.
  assert.equal(spent(state({ hubs: { pc: down } })), 55);
});

test('tasks wait while the count is being added up, but not for a machine that is away or failed', () => {
  assert.equal(stillAdding(state(), 0), false);
  assert.equal(stillAdding(state({ usage: null }), 0), true);
  assert.equal(stillAdding(state({ usage: null, usageError: 'no' }), 0), false);
  assert.equal(stillAdding(state({ usageElsewhere: {} }), 1e9), true);
  assert.equal(stillAdding(state({ usageElsewhere: { pc: read(null, { error: 'no' }) } }), 0), false);
  assert.equal(stillAdding(state({ usageElsewhere: {}, hubs: { pc: down } }), 0), false);
  assert.equal(stillAdding(state({ usageElsewhere: {}, hubs: { pc: { state: 'connecting' } } }), 1000), true);
  assert.equal(stillAdding(state({ usageElsewhere: {}, hubs: { pc: { state: 'connecting' } } }), 60_000), false);
});

test("a project's own budget counts its clone on pc, and holds what would start there", () => {
  const s = state({
    prefs: {},
    projects: { shop: { id: 'shop', name: 'shop', repo_path: '/code/shop' }, 'pc-shop': { id: 'pc-shop', name: 'shop', repo_path: '/home/dev/shop' }, blog: { id: 'blog', name: 'blog', repo_path: '/code/blog' } },
    machineOf: { 'pc-shop': 'pc' },
    usage: report(b('mac', 6, { cwd: '/code/shop' })),
    usageElsewhere: { pc: read(report(b('pc', 6, { cwd: '/home/dev/shop' }))) },
  });
  assert.equal(budgeted({}, { shop: { dailyBudget: 10 } }), true);
  assert.equal(budgeted({}, { shop: {} }), false);
  const h = projectHolds(s, { shop: { dailyBudget: 10 } }, NOW);
  assert.equal(h.shop.spent, 12);
  assert.deepEqual(Object.keys(h).sort(), ['pc-shop', 'shop']);
  // The clone's own budget is its own.
  assert.deepEqual(Object.keys(projectHolds(s, { shop: { dailyBudget: 10 }, 'pc-shop': { dailyBudget: 90 } }, NOW)), ['shop']);
});

test("pc's own server counts what the apps say the Mac spent, two apps on one Mac once", () => {
  const app = budgetReport(state({ usage: report(b('mac', 30, { cwd: '/code/shop' }), b('mac', 1, { cwd: '/code/shop' }), b('old', 9, { hour: NOW - 20 * DAY })) }));
  const rows = spentElsewhere(app, 'pc', (x) => (x.cwd === '/code/shop' ? '/home/dev/shop' : x.cwd), NOW);
  assert.deepEqual(rows, [[NOW - 3600, 31, 3100, 'claude', 'mac', '/home/dev/shop']]);
  assert.deepEqual(spentElsewhere(app, null, (x) => x.cwd, NOW).map((r) => r[4]), ['pc']);
  const note = (client, spent) => ({ client, at: 1, leads: [], spent });
  const serve = state({ hubs: {}, usage: report(b('pc', 25)), projects: { s: { id: 's', name: 'shop', repo_path: '/home/dev/shop' } }, usageElsewhere: spentFrom([note('live', rows), note('dev', rows), { client: 'phone', at: 2, leads: [] }]) });
  assert.equal(spent(serve), 56);
  assert.equal(projectHolds(serve, { s: { dailyBudget: 30 } }, NOW).s.spent, 31);
  assert.deepEqual(toldReport([]).buckets, []);
});

test("pc's server is told a budget set on the Mac's copy, for the lead in its clone", () => {
  const projects = { shop: { id: 'shop', name: 'shop', repo_path: '/code/shop' }, 'pc-shop': { id: 'pc-shop', name: 'shop', repo_path: '/home/dev/shop' }, blog: { id: 'blog', name: 'blog', repo_path: '/code/blog' } };
  const app = state({ prefs: {}, projects, machineOf: { 'pc-shop': 'pc' } });
  const cards = { shop: { dailyBudget: 10 }, 'pc-shop': { notes: 'x' }, blog: {} };
  const told = cardsWithBudgets(app, cards)['pc-shop'];
  assert.deepEqual(told, { notes: 'x', dailyBudget: 10 });
  assert.deepEqual(cardsWithBudgets(app, cards).blog, {});
  // $8 there and $8 here: over $10 on pc's server too.
  const serve = state({ prefs: {}, hubs: {}, projects: { 'pc-shop': projects['pc-shop'] }, usage: report(b('pc', 8, { cwd: '/home/dev/shop' })), usageElsewhere: spentFrom([{ client: 'live', at: 1, leads: [], spent: [[NOW - 3600, 8, 800, 'claude', 'mac', '/home/dev/shop']] }]) });
  assert.equal(projectHolds(serve, { 'pc-shop': told }, NOW)['pc-shop'].spent, 16);
  // One with a budget of its own keeps it.
  assert.equal(cardsWithBudgets(app, { shop: { dailyBudget: 10 }, 'pc-shop': { dailyBudget: 90 } })['pc-shop'].dailyBudget, 90);
});

test("a machine's server keeps what it was told while the app is still adding up", () => {
  const rows = (r) => r.buckets.map((x) => x.session);
  const tell = (over, cards = {}, opened = 60_000) => tellSpent(state(over), cards, opened, rows);
  assert.deepEqual(tell({}), ['mac', 'pc']);
  assert.equal(tell({ usage: null }), undefined);
  assert.equal(tell({ usage: null, usageError: 'no' }), undefined);
  assert.equal(tell({ usageElsewhere: {} }), undefined);
  // With no budget any more, what it was told goes.
  assert.deepEqual(tell({ prefs: {}, usage: null }), []);
  assert.deepEqual(tell({ prefs: {} }, { shop: { dailyBudget: 5 } }), ['mac', 'pc']);
});

test("today's spend is every machine's only while a budget keeps them read, and says whose it is", () => {
  const now = () => Math.floor(Date.now() / 1000);
  const at = { usage: report(b('mac', 30, { hour: now() })), usageElsewhere: { pc: read(report(b('pc', 25, { hour: now() }))) } };
  const today = (over, cards = {}) => [todayOf(state({ ...at, ...over }), cards).cost, todayWhose(state({ ...at, ...over }), cards)];
  assert.deepEqual(today({}), [55, 'all machines']);
  assert.deepEqual(today({ prefs: {} }), [30, 'this machine']);
  assert.deepEqual(today({ prefs: {} }, { shop: { dailyBudget: 5 } }), [55, 'all machines']);
  assert.deepEqual(today({ hubs: { pc: up, box: down } }), [55, '2 of 3 machines']);
  assert.deepEqual(today({ hubs: {} }), [30, '']);
});

test('what is said once, and in Settings', () => {
  assert.equal(machinesTogether(['pc']), 'Budgets now count agents on pc too, so queued tasks may wait sooner');
  assert.equal(whoseBudgets('This Mac', ['pc']), 'Every machine counts: This Mac and pc together.');
  assert.equal(whoseBudgets('This Mac', []), '');
});
