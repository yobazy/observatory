import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MACHINE, PROJECT_ROWS, across, everyWrite, fromWords, outOfStep, projectValue, projectWrite, threadCareOf, threadCareWrite } from '../src/nebula/settingsPages.ts';
import { entryIn, entryOf, reconcile } from '../src/nebula/projectFields.ts';

const REPO = '/r/garden';
const machine = (over = {}) => ({ ...EMPTY_MACHINE, ...over });
const card = (over = {}) => ({
  description: '',
  skills: [],
  skillNotes: {},
  taskKinds: [],
  policy: 'isolated',
  concurrency: 1,
  isHome: false,
  homeFolder: null,
  schedulingInstruction: '',
  pushAfterTurn: false,
  ...over,
});

test('a project with no settings of its own shows every row at its default, and says so', () => {
  const m = machine({ prefs: { permissionsDefault: 'review' }, sync: { on: true, repos: [] } });
  for (const r of PROJECT_ROWS) assert.equal(projectValue(r.id, m, REPO).from, 'default', r.id);
  assert.equal(fromWords(projectValue('project-permissions', m, REPO)), 'Reviewer approves · default');
  assert.equal(fromWords(projectValue('project-care', m, REPO)), 'Standard · default');
  assert.equal(fromWords(projectValue('project-main-sync', m, REPO)), 'On · default');
  assert.equal(fromWords(projectValue('project-run', m, REPO)), "The checkout's .nebula.json · default");
  assert.equal(fromWords(projectValue('project-hidden', m, REPO)), 'Shown · default');
});

test("Run free on the phone writes the project's permissions through write_project_setting, and reads back as its own", () => {
  const m = machine({ settings: { projects: { [REPO]: { run_command: 'npm run dev' } } } });
  const { write, next } = projectWrite('project-permissions', 'free', REPO, m);
  assert.deepEqual(write, { cmd: 'write_project_setting', args: { repo: REPO, field: 'permissions', value: 'free' } });
  assert.equal(fromWords(projectValue('project-permissions', next, REPO)), 'Run free · this project');
  // The rest of the project's entry stays.
  assert.equal(projectValue('project-run', next, REPO).value, 'npm run dev');
  // Back to Default removes the field, so the file reads as before.
  const back = projectWrite('project-permissions', 'default', REPO, next);
  assert.deepEqual(back.write.args, { repo: REPO, field: 'permissions', value: '' });
  assert.deepEqual(back.next.settings, { projects: { [REPO]: { run_command: 'npm run dev' } } });
});

test("the desktop's card takes what the phone wrote, and the file takes what the desktop changed", () => {
  // The phone set Run free; the desktop had seen nothing there.
  const phone = reconcile(card(), { permissions: 'free' }, {});
  assert.deepEqual(phone.patch, { permissions: 'free' });
  assert.deepEqual(phone.writes, {});
  assert.deepEqual(phone.seen, { permissions: 'free' });
  // Then the desktop picked Reviewer approves: the file follows.
  const desk = reconcile(card({ permissions: 'review' }), { permissions: 'free' }, { permissions: 'free' });
  assert.deepEqual(desk.patch, {});
  assert.deepEqual(desk.writes, { permissions: 'review' });
  assert.deepEqual(desk.seen, { permissions: 'review' });
  // The phone put it back to Default: the card follows the default again.
  const cleared = reconcile(card({ permissions: 'free' }), {}, { permissions: 'free' });
  assert.deepEqual(cleared.patch, { permissions: undefined });
  assert.deepEqual(cleared.writes, {});
});

test("the first time, the file's fields go into the card and the card's others into the file", () => {
  const r = reconcile(card({ care: 'careful', pushAfterTurn: true, sharedFiles: [{ path: '.env', mode: 'copy' }] }), { permissions: 'free', where_tasks_run: 'shared' }, null);
  assert.deepEqual(r.patch, { permissions: 'free', policy: 'shared', concurrency: 1 });
  assert.deepEqual(r.writes, { care: 'careful', push_after_turn: 'on', shared_files: 'copy .env' });
  assert.deepEqual(r.seen, { permissions: 'free', care: 'careful', where_tasks_run: 'shared', push_after_turn: 'on', shared_files: 'copy .env' });
});

test('shared files go only from the card to the file, never back', () => {
  const r = reconcile(card({ sharedFiles: [{ path: 'node_modules', mode: 'link' }] }), { shared_files: 'copy .env' }, { shared_files: 'link node_modules' });
  assert.deepEqual(r.patch, {});
  assert.deepEqual(r.writes, { shared_files: 'link node_modules' });
});

test('a card read back from its entry is the same card', () => {
  const c = card({ description: 'The garden app', permissions: 'review', care: 'quick', scopeOff: true, policy: 'shared', concurrency: 3, startFrom: 'develop', pushAfterTurn: true, checks: ['npm test', 'npm run lint'], reviewOff: true, dailyBudget: 20 });
  const e = entryOf(c);
  const back = reconcile(card(), e, {});
  assert.deepEqual({ ...card(), ...back.patch }, c);
  // And the phone reads it through the same settings the serve answers.
  assert.deepEqual(entryIn({ projects: { [REPO]: { ...e, run_command: 'x' } } }, REPO), e);
});

test('Every thread says one value where the machines agree, and each where they differ', () => {
  const pc = machine({ prefs: { careDefault: 'careful' } });
  const mac = machine({ prefs: {} });
  assert.deepEqual(across('care-default', [{ name: 'pc', m: pc }, { name: 'Mac', m: mac }]), { value: null, text: 'pc: Careful · Mac: Standard', missing: [] });
  assert.deepEqual(across('care-default', [{ name: 'pc', m: mac }, { name: 'Mac', m: mac }]), { value: 'standard', text: 'Standard', missing: [] });
  // A machine not reached isn't counted, and is named.
  assert.deepEqual(across('care-default', [{ name: 'pc', m: pc }, { name: 'Mac', m: null }]), { value: 'careful', text: 'Careful', missing: ['Mac'] });
  assert.equal(outOfStep(['Mac']), "Mac wasn't reached, so it's out of step until you change it there.");
  // A machine without session health doesn't say, and isn't made to.
  assert.deepEqual(across('idle-compaction', [{ name: 'pc', m: machine({ health: { idleCompaction: true, autoContinue: false } }) }, { name: 'Mac', m: mac }]).missing, ['Mac']);
});

test('choosing Standard writes each machine the way its desktop saves it', () => {
  const pc = machine({ prefs: { careDefault: 'careful', mode: 'dark' } });
  const { write, next } = everyWrite('care-default', 'standard', pc);
  assert.deepEqual(write, { cmd: 'write_desktop_prefs', args: { prefs: {}, removed: ['careDefault'] } });
  assert.deepEqual(next.prefs, { mode: 'dark' });
  assert.deepEqual(everyWrite('care-default', 'careful', machine()).write.args, { prefs: { careDefault: 'careful' }, removed: [] });
  assert.deepEqual(everyWrite('idle-compaction', 'off', machine({ health: { idleCompaction: true, autoContinue: true } })), {
    write: { cmd: 'set_session_health', args: { idleCompaction: false, autoContinue: null } },
    next: machine({ health: { idleCompaction: false, autoContinue: true } }),
  });
  assert.deepEqual(everyWrite('main-sync-default', 'on', machine()).write, { cmd: 'set_main_sync', args: { on: true, repo: null, mode: null } });
  assert.deepEqual(everyWrite('auto-close', 'off', machine()).write.args, { prefs: { autoCloseSafe: false }, removed: [] });
});

test("a thread's care is set and cleared without touching the other threads'", () => {
  const m = machine({ prefs: { careLevels: { 'agent-2': 'quick' } } });
  const { write, next } = threadCareWrite('agent-1', 'careful', m);
  assert.deepEqual(write.args, { prefs: { careLevels: { 'agent-2': 'quick', 'agent-1': 'careful' } }, removed: [] });
  assert.equal(threadCareOf(next, 'agent-1'), 'careful');
  assert.deepEqual(threadCareWrite('agent-1', 'default', next).write.args.prefs, { careLevels: { 'agent-2': 'quick' } });
});

test('hiding a project from the phone keeps the other hidden ones', () => {
  const m = machine({ prefs: { hiddenProjects: { '/r/old': 5 } } });
  const { write, next } = projectWrite('project-hidden', 'on', REPO, m, 9);
  assert.deepEqual(write.args, { prefs: { hiddenProjects: { '/r/old': 5, [REPO]: 9 } }, removed: [] });
  assert.equal(projectValue('project-hidden', next, REPO).shown, 'Hidden');
});

test("the phone's project page has its groups in the order the desktop's page has them", async () => {
  const { readFileSync } = await import('node:fs');
  const { PROJECT_GROUPS } = await import('../src/nebula/settingsPages.ts');
  const page = readFileSync(new URL('../src/components/ProjectPage.tsx', import.meta.url), 'utf8');
  const at = (title) => page.indexOf(`"${title}"`);
  // The groups both have; "In the list" is the phone's own, and comes last.
  const shared = PROJECT_GROUPS.map((g) => g.title).filter((t) => at(t) >= 0);
  assert.equal(shared.length, 3);
  assert.deepEqual([...shared].sort((a, b) => at(a) - at(b)), shared);
  assert.equal(PROJECT_GROUPS.at(-1).title, 'In the list');
});
