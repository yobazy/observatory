// The task board's saved tasks becoming workspaces (S207): what each turns
// into, then the move itself in a real browser. Each goes over once, the old
// copy is never written, and one with no project here is asked about.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asWorkspace, movedIn } from '../src/nebula/oldTasks.ts';
import { tookReports } from '../src/nebula/workspacePlan.ts';
import { workspacesIn } from '../src/nebula/workspaces.ts';
import { openPage, src } from './support/page.mjs';

const PLACE = { machine: null, repo: '/r/shop' };
const steps = () => [
  { owner: 'work', text: 'Build it', done: true, note: 'Built', thread: 'a1' },
  { owner: 'check', text: 'Run the checks', thread: 'a2' },
  { owner: 'work', text: 'Tidy up', thread: 'a2' },
  { owner: 'verify', text: 'Sign off' },
];
const RUN = { thread: 'a2', token: 'tok', end: 3, at: 50 };
const task = (more = {}) => ({ id: 'x', project: 'p1', title: 'Faster search', steps: steps(), ...more });
const all = () => true;
const as = (t, joins = all) => asWorkspace(t, PLACE, 100, joins);

test('a task becomes a workspace with its steps, owners, results and threads, and reads back the same', () => {
  const w = as(task());
  assert.deepEqual(w.plan[0], { id: 's1', text: 'Build it', owner: 'work', done: true, note: 'Built', thread: 'a1' });
  assert.deepEqual(w.plan.map((s) => s.owner), ['work', 'check', 'work', 'verify']);
  assert.deepEqual(w.threads, ['a1', 'a2']);
  assert.deepEqual(as(task(), (t) => t === 'a2').threads, ['a2']);
  assert.deepEqual(workspacesIn({ workspaces: JSON.parse(JSON.stringify([w])) }), [w]);
  const failed = as(task({ steps: [{ owner: 'work', text: 'Build', failed: 'no npm', thread: 'a1' }] }));
  assert.equal(failed.plan[0].failed, 'no npm');
});

test('a turn under way goes on, and its thread still reports by the numbers it was given', () => {
  const w = as(task({ run: RUN }));
  assert.deepEqual(w.run, { thread: 'a2', token: 'tok', at: 50, from: 1, ids: ['s2', 's3'] });
  const [after] = tookReports([w], w.id, 'TASK-tok 1 done: Built\nTASK-tok 2 done: 30 passed\nTASK-tok 4 done: mine', 200);
  assert.deepEqual(after.plan.map((s) => !!s.done), [true, true, false, false]);
  assert.equal(after.plan[1].note, '30 passed');
});

test('it is in Active while it is going: not one put off, never begun or finished', () => {
  const active = (more) => as(task(more)).active;
  assert.equal(active(), 100);
  assert.equal(active({ later: true }), undefined);
  assert.equal(active({ steps: [{ owner: 'work', text: 'Build' }] }), undefined);
  assert.equal(active({ steps: [{ owner: 'do', text: 'Call' }] }), 100);
  assert.equal(active({ steps: steps().map((s) => ({ ...s, done: true })) }), undefined);
});

test('words too long for a name or a step are kept whole', () => {
  const long = 'word '.repeat(130).trim();
  const w = as(task({ title: long.slice(0, 300), steps: [{ owner: 'work', text: long }] }));
  assert.ok(w.name.length <= 80 && w.goal === long.slice(0, 300).trim());
  assert.ok(w.plan[0].text.length <= 500 && w.plan[0].note === long);
});

test('moved again it is there once, and a thread in another workspace stays there', () => {
  const other = { id: 'w', name: 'Other', ...PLACE, threads: ['a1'], plan: [], at: 1 };
  const list = movedIn([other], as(task()));
  assert.deepEqual(list.map((w) => w.threads), [['a1'], ['a2']]);
  assert.equal(movedIn(list, as(task())), list);
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { HomeOldTasks } from "${src}components/HomeOldTasks.tsx";
import { notePrefsIn } from "${src}nebula/landed.ts";
import { useMoveOldTasks } from "${src}nebula/oldTasksStore.ts";
import { getState, setState, useAppState } from "${src}nebula/store.ts";
import { loadPrefs } from "${src}nebula/theme.ts";
import { ungroup } from "${src}nebula/workspaceStore.ts";
const project = (id, name) => ({ id, name, repo_path: "/r/" + name, sort_order: 0 });
Object.assign(window, { ungroup, land: () => setState({ hubs: { pc: { url: "", state: "connected", since: null, reason: null, loaded: true } }, projects: { ...getState().projects, p2: project("p2", "site") }, machineOf: { p2: "pc" } }) });
function App() { useMoveOldTasks(); const s = useAppState(); return <><p role="status">{s.flash?.text ?? ""}</p><main><h1>Home</h1><HomeOldTasks /></main></>; }
void loadPrefs().then((prefs) => {
  notePrefsIn();
  setState({ loaded: true, prefs: { ...prefs, machineList: [{ name: "pc", url: "https://pc.example.ts.net:7420" }] }, projects: { p1: project("p1", "shop") }, hubs: { pc: { url: "", state: "connecting", since: null, reason: null, loaded: false } } });
  createRoot(document.getElementById("root")).render(<App />);
});
`;
const BOARD = JSON.stringify({ tasks: [task(), task({ id: 'y', project: 'p2', title: 'On pc' }), task({ id: 'z', project: 'gone', title: 'Lost one' }), task({ id: 'me', project: '', title: 'Call the bank', steps: [{ owner: 'do', text: 'Call' }] })], verify: {} });

test('each task moves once, when its project is in; one with no project here waits to be placed; the old copy stays', { timeout: 90_000 }, async (t) => {
  const { page, ready } = await openPage(t, PAGE, { before: [(b) => localStorage.setItem('observatory.sharedTasks.v1', b), BOARD] });
  await ready(page.getByRole('heading', { name: 'Home' }));
  const names = () => page.evaluate(() => (JSON.parse(localStorage.getItem('observatory.prefs') ?? '{}').workspaces ?? []).map((w) => `${w.name} ${w.machine} ${w.repo}`));
  const until = async (n) => {
    for (let i = 0; i < 100 && (await names()).length !== n; i++) await page.waitForTimeout(50);
    return names();
  };
  assert.deepEqual(await until(1), ['Faster search null /r/shop']);
  // pc may yet have the others' projects, so nothing is asked.
  assert.equal(await page.getByText('Lost one').count(), 0);
  await page.evaluate(() => window.land());
  assert.deepEqual((await until(2))[1], 'On pc pc /r/site');
  await page.getByRole('heading', { name: '2 tasks need a project' }).waitFor();
  await page.getByRole('combobox', { name: /Lost one/ }).selectOption({ label: 'shop' });
  await page.getByRole('listitem').filter({ hasText: 'Lost one' }).getByRole('button', { name: 'Move' }).click();
  assert.equal((await until(3))[2], 'Lost one null /r/shop');

  // Ungrouped, it doesn't come back; the one not placed is still asked about.
  await page.evaluate(() => window.ungroup('t-x'));
  await until(2);
  await page.reload();
  await page.getByRole('heading', { name: 'Home' }).waitFor();
  await page.evaluate(() => window.land());
  await page.getByRole('heading', { name: 'A task needs a project' }).waitFor();
  assert.equal((await names()).length, 2);
  await page.getByRole('button', { name: 'Leave it out' }).click();
  await page.getByRole('heading', { name: 'A task needs a project' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => localStorage.getItem('observatory.sharedTasks.v1')), BOARD);
});
