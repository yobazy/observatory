import test from 'node:test';
import assert from 'node:assert/strict';
import { changedCounts, changedRows, isChanged, resetFor, settingDefaults } from '../src/nebula/settingsChanged.ts';
import { HAND_ROWS, SETTINGS_NAV, SETTINGS_TABS, settingsTabOf } from '../src/nebula/settingsRows.ts';

// The data rows tested here are written out, shaped as settings.ts declares them.
const ROWS = [
  { type: 'bool', key: 'prewarm_agents', label: 'Warm spare agent', hint: '', def: true },
  { type: 'bool', key: 'hide_card_marks', label: 'Card marks', hint: '', def: false, invert: true, tui: true },
  { type: 'choice', key: 'session_idle_timeout', label: 'Idle session timeout', hint: '', def: '5m', options: ['off', '1m', '5m'] },
  { type: 'bool', key: 'pi_enabled', label: 'Enabled', hint: '', def: false, unset: true },
  { type: 'text', key: 'claude_model', label: 'Model', hint: '', def: 'default' },
  { type: 'text', key: 'worktree_base_branch', label: 'Worktree base branch', hint: '', def: '' },
];
const D = settingDefaults(ROWS);
const ctx = (over = {}) => ({ prefs: {}, settings: {}, layout: 'river', ...over });
const changed = (id, over) => isChanged(D, id, ctx(over));

test('a switch is changed only when it reads other than its default, however it was saved', () => {
  // On unless turned off, saved as the value itself.
  assert.equal(changed('sidebar-cat', {}), false);
  assert.equal(changed('sidebar-cat', { prefs: { pet: false } }), true);
  assert.equal(changed('sidebar-cat', { prefs: { pet: true } }), false);
  // Off unless turned on, saved as `on || undefined`.
  assert.equal(changed('triage-on', { prefs: { triageOn: true } }), true);
  assert.equal(changed('triage-on', { prefs: { triageOn: false } }), false);
  assert.deepEqual(resetFor(D, 'sidebar-cat', ctx({ prefs: { pet: false } })), { kind: 'prefs', prefs: { pet: undefined } });
});

test('a typed command, a picked number and a segmented choice each compare with their own default', () => {
  assert.equal(changed('router', { prefs: { routerCommand: 'codex exec' } }), true);
  assert.equal(changed('router', { prefs: { routerCommand: '' } }), false);
  assert.equal(changed('triage-stale', { prefs: { triageStaleDays: 7 } }), false);
  assert.equal(changed('triage-stale', { prefs: { triageStaleDays: 3 } }), true);
  assert.equal(changed('task-budget', { prefs: { taskBudget: 25 } }), true);
  // The cap is read as the app reads it: nonsense is the default, Automatic.
  assert.equal(changed('dispatch-cap', { prefs: {} }), false);
  assert.equal(changed('dispatch-cap', { prefs: { dispatchCap: 0 } }), false);
  assert.equal(changed('dispatch-cap', { prefs: { dispatchCap: 8 } }), true);
  assert.equal(changed('app-mode', { prefs: { mode: 'system' } }), false);
  assert.equal(changed('app-mode', { prefs: { mode: 'dark' } }), true);
  assert.equal(changed('reader-width', { prefs: { readerWidth: 'wide' } }), true);
  // Read view detail: Settings' level, not a thread's own.
  assert.equal(changed('read-detail', { prefs: { readDetail: 'verbose' } }), true);
  assert.equal(changed('read-detail', { prefs: { threadReadDetail: { a1: 'verbose' } } }), false);
  assert.equal(changed('automation-labels', { prefs: { automationLabels: ['com.example.'] } }), true);
  assert.equal(changed('automation-labels', { prefs: { automationLabels: [] } }), false);
  assert.deepEqual(resetFor(D, 'triage-stale', ctx()), { kind: 'prefs', prefs: { triageStaleDays: undefined } });
});

test('the terminal size is changed by its clamped value, so 13 written out is still the default', () => {
  assert.equal(changed('terminal-size', { prefs: { terminalFontSize: 13 } }), false);
  assert.equal(changed('terminal-size', { prefs: { terminalFontSize: 15 } }), true);
  assert.equal(changed('terminal-font', { prefs: { terminalFont: 'plex' } }), false);
  assert.equal(changed('terminal-font', { prefs: { terminalFont: 'no-such-face' } }), false);
  assert.equal(changed('terminal-font', { prefs: { terminalFont: 'menlo' } }), true);
});

test('a row made of two values is changed by either, and its reset clears both', () => {
  assert.equal(changed('sounds', { prefs: { soundVolume: 0.5, sounds: true } }), false);
  assert.equal(changed('sounds', { prefs: { soundVolume: 0.8 } }), true);
  assert.equal(changed('sounds', { prefs: { sounds: false } }), true);
  assert.deepEqual(resetFor(D, 'sounds', ctx()), { kind: 'prefs', prefs: { sounds: undefined, soundVolume: undefined } });
  assert.equal(changed('quiet-hours', { prefs: { quietTo: '07:00' } }), true);
  // Quiet hours are on, 22:00 to 08:00, until changed (S98): those written out are no change.
  assert.equal(changed('quiet-hours', { prefs: { quietFrom: '22:00', quietTo: '08:00' } }), false);
  assert.equal(changed('quiet-hours', { prefs: { quietHours: false } }), true);
  assert.deepEqual(resetFor(D, 'quiet-hours', ctx()), { kind: 'prefs', prefs: { quietHours: undefined, quietFrom: undefined, quietTo: undefined } });
});

test("nebula's data rows compare with their def, inverted switches by what's stored, and reset writes the def", () => {
  assert.equal(changed('prewarm_agents', {}), false);
  assert.equal(changed('prewarm_agents', { settings: { prewarm_agents: false } }), true);
  // Shown as "Card marks" on, stored as hide_card_marks false.
  assert.equal(changed('hide_card_marks', { settings: { hide_card_marks: false } }), false);
  assert.equal(changed('hide_card_marks', { settings: { hide_card_marks: true } }), true);
  assert.equal(changed('session_idle_timeout', { settings: { session_idle_timeout: '1m' } }), true);
  assert.equal(changed('claude_model', { settings: { claude_model: 'default' } }), false);
  assert.equal(changed('claude_model', { settings: { claude_model: 'opus' } }), true);
  assert.equal(changed('worktree_base_branch', { settings: { worktree_base_branch: 'develop' } }), true);
  assert.deepEqual(resetFor(D, 'hide_card_marks', ctx()), { kind: 'setting', key: 'hide_card_marks', value: false });
  assert.deepEqual(resetFor(D, 'claude_model', ctx()), { kind: 'setting', key: 'claude_model', value: 'default' });
});

test("the color theme is nebula's theme setting, and the sidebar layout is its own record", () => {
  assert.equal(changed('color-theme', { settings: { theme: 'Default' } }), false);
  assert.equal(changed('color-theme', { settings: { theme: 'ocean' } }), true);
  assert.deepEqual(resetFor(D, 'color-theme', ctx()), { kind: 'setting', key: 'theme', value: 'default' });
  assert.equal(changed('one-column-sidebar', { layout: 'columns' }), true);
  assert.deepEqual(resetFor(D, 'one-column-sidebar', ctx()), { kind: 'layout', layout: 'river' });
});

test("putting an agent's Enabled back takes the key out, so the terminal app keeps its own default", () => {
  assert.equal(changed('pi_enabled', { settings: { pi_enabled: true } }), true);
  assert.deepEqual(resetFor(D, 'pi_enabled', ctx()), { kind: 'setting', key: 'pi_enabled', value: null });
  assert.equal(changed('pi_enabled', { settings: { pi_enabled: null } }), false);
});

test("a model cleared by hand is the agent's own, so it isn't changed", () => {
  assert.equal(changed('claude_model', { settings: { claude_model: '' } }), false);
  assert.equal(changed('claude_model', { settings: { claude_model: 'opus' } }), true);
});

test("a project's commands are changed for the project shown, and reset clears that project's", () => {
  const settings = { projects: { '/repos/demo': { run_command: 'npm run dev' } } };
  assert.equal(changed('project-run', { settings, repo: '/repos/demo' }), true);
  assert.equal(changed('project-open', { settings, repo: '/repos/demo' }), false);
  assert.equal(changed('project-run', { settings, repo: '/repos/other' }), false);
  assert.equal(changed('project-run', { settings }), false);
  assert.deepEqual(resetFor(D, 'project-run', ctx({ settings, repo: '/repos/demo' })), { kind: 'project', repo: '/repos/demo', field: 'run_command' });
});

test("a row folded under a switch counts while that switch is on, whether you turned it on or it came that way", () => {
  const prefs = { suggestCommand: 'codex exec', parkDays: 30, reviewCommand: 'codex review' };
  // Suggestions are on until you turn them off (2026-12-21), so their command counts.
  assert.deepEqual([...changedRows(D, HAND_ROWS, ctx({ prefs }))].sort(), ['review-command', 'suggest-command']);
  // Turned off, the switch counts and the command under it doesn't.
  assert.deepEqual([...changedRows(D, HAND_ROWS, ctx({ prefs: { ...prefs, suggestNext: false } }))].sort(), ['review-command', 'suggest-on']);
  assert.deepEqual([...changedRows(D, HAND_ROWS, ctx({ prefs: { ...prefs, parkOn: true } }))].sort(), ['park-days', 'park-on', 'review-command', 'suggest-command']);
  // ⌘K's model is off until you turn it on.
  const model = { intentModel: { model: 'qwen3:32b' } };
  assert.deepEqual([...changedRows(D, HAND_ROWS, ctx({ prefs: model }))], []);
  assert.deepEqual([...changedRows(D, HAND_ROWS, ctx({ prefs: { intentModel: { ...model.intentModel, on: true } } }))].sort(), ['do-model', 'do-model-name']);
});

test("cleanup's rules count as changed only while cleanup is on, and resetting one asks for the list again", () => {
  const off = ctx({ prefs: { cleanup: { merged: false, idleDays: 14 } } });
  assert.deepEqual([...changedRows(D, HAND_ROWS, off)], []);
  const on = ctx({ prefs: { cleanup: { on: true, merged: false, idleDays: 14, confirmed: true } } });
  assert.deepEqual([...changedRows(D, HAND_ROWS, on)].sort(), ['cleanup', 'cleanup-idle', 'cleanup-merged']);
  assert.deepEqual(resetFor(D, 'cleanup-merged', on), {
    kind: 'prefs',
    prefs: { cleanup: { on: true, merged: undefined, idleDays: 14, confirmed: false } },
  });
});

test('each section counts its own changed rows', () => {
  const c = ctx({ prefs: { pet: false, triageOn: true, routerCommand: 'codex exec', keepUseLog: true } });
  const rows = changedRows(D, HAND_ROWS, c);
  assert.deepEqual(changedCounts(HAND_ROWS, rows), { Appearance: 1, 'Dispatch & automations': 2, Privacy: 1 });
});

test('every hand-written row that holds a value has a default; the rest are actions and lists', () => {
  const without = HAND_ROWS.filter((e) => resetFor(D, e.id, ctx()) === null).map((e) => e.id);
  assert.deepEqual(without, [
    // Merged worktrees cleaning up (S160): kept by each machine (autoclean/store.rs).
    'autoclean',
    'cleanup-list',
    'launch-table',
    'agent-cli-check-now',
    'status-hooks-remove',
    // Session health (S85): kept by the machine (health/store.rs), not a pref.
    'idle-compaction',
    'auto-continue',
    'handoff',
    'quick-commands',
    // Where the assistant lives is said to every machine, so it's moved, not reset.
    'assistant-home',
    'project-leads',
    'top-lead',
    'lead-answers',
    'ask-line',
    // Keeping main up to date (S87): kept by the machine (sync/store.rs).
    'main-sync-default',
    // Picked by whether it's a git repo: there's no one default to compare with.
    'project-where',
    // S87, by the machine, as above.
    'project-main-sync',
    'project-lead',
    // Drafted from the project's files.
    'project-description',
    'project-skills',
    'project-task-kinds',
    'project-scheduling',
    // This Mac's phone server (S74) and pairing: the system's state, not a pref.
    'phone-serve',
    'pair-phone',
    'paired-devices',
    'phone-updates',
    // The n8n instance (S145): kept by the machine (n8n/store.rs), its key in the Keychain.
    'n8n-instance',
    'pair-machine',
    // Acting for its project leads (S165): kept by each machine (lead_hand/store.rs).
    'lead-hands',
    'updates',
    // The conversation index: kept by each machine (convo_index.rs).
    'convo-index',
    'metrics-view',
    // The weekly review's: kept by the machine that holds the metrics (week/store.rs).
    'week-review',
    'week-talk',
    'week-projects',
    'use-log-file',
    'moments',
    // Settings › Shortcuts › ⌘K commands' Test (S143): a button.
    'do-test',
  ]);
  for (const id of without) assert.equal(changed(id, { prefs: { pet: false } }), false);
});

test("a project's Permissions and Care are changed only when it sets its own, and putting them back follows the default", () => {
  const card = { description: '', skills: [], skillNotes: {}, taskKinds: [], policy: 'isolated', concurrency: 1, isHome: false, homeFolder: null, schedulingInstruction: '', pushAfterTurn: false };
  assert.equal(changed('project-permissions', { card }), false);
  assert.equal(changed('project-permissions', { card: { ...card, permissions: 'ask' } }), true);
  assert.equal(changed('project-care', { card: { ...card, care: 'standard' } }), true);
  assert.equal(changed('project-care', { card: null }), false);
  assert.deepEqual(resetFor(D, 'project-permissions', ctx({ card: { ...card, permissions: 'free' } })), { kind: 'card', patch: { permissions: undefined } });
  assert.equal(changed('project-push', { card: { ...card, pushAfterTurn: true } }), true);
  assert.equal(changed('project-scripts', { card: { ...card, useOrcaYaml: true } }), true);
  assert.equal(changed('project-scripts', { card: { ...card, setupCommand: '' } }), false);
  assert.equal(changed('project-shared-files', { card }), false);
  assert.equal(changed('project-shared-files', { card: { ...card, sharedFiles: [{ path: '.env', mode: 'copy' }] } }), true);
  assert.deepEqual(resetFor(D, 'project-shared-files', ctx({ card: { ...card, sharedFiles: [{ path: '.env', mode: 'copy' }] } })), { kind: 'card', patch: { sharedFiles: undefined } });
  // Home's plain folder is Home as long as it has a card: nothing to put back.
  assert.equal(changed('project-home', { card: { ...card, isHome: true } }), true);
  assert.equal(changed('project-home', { card: { ...card, isHome: true }, folderHome: true }), false);
  // The defaults themselves: Ask and Standard are where they start.
  assert.equal(changed('permissions-default', { prefs: { permissionsDefault: 'ask' } }), false);
  assert.equal(changed('permissions-default', { prefs: { permissionsDefault: 'review' } }), true);
  assert.equal(changed('care-default', { prefs: { careDefault: 'careful' } }), true);
  assert.deepEqual(resetFor(D, 'care-default', ctx()), { kind: 'prefs', prefs: { careDefault: undefined } });
});

test('every section is listed once in the nav, and a tab saved before the sections opens where its rows went', () => {
  const listed = SETTINGS_NAV.flatMap((g) => g.tabs);
  assert.deepEqual([...listed].sort(), [...SETTINGS_TABS].sort());
  assert.equal(new Set(listed).size, listed.length);
  assert.equal(settingsTabOf('Agents'), 'Agents');
  assert.equal(settingsTabOf('General'), 'Sessions');
  assert.equal(settingsTabOf('Project'), 'Projects');
  assert.equal(settingsTabOf('Project commands'), 'Projects');
  assert.equal(settingsTabOf('Experimental'), 'Terminal app');
  assert.equal(settingsTabOf('Nonsense'), 'Appearance');
});

test("⌘K's model fallback counts as changed field by field, and putting one back keeps the others", () => {
  assert.equal(changed('do-model', {}), false);
  assert.equal(changed('do-model', { prefs: { intentModel: { on: true } } }), true);
  assert.equal(changed('do-endpoint', { prefs: { intentModel: { endpoint: '' } } }), false);
  // An address saved with no switch beside it is on; putting the switch back turns it off.
  const kept = ctx({ prefs: { intentModel: { endpoint: 'http://127.0.0.1:7777' } } });
  assert.equal(changed('do-model', { prefs: kept.prefs }), true);
  assert.deepEqual(resetFor(D, 'do-model', kept), { kind: 'prefs', prefs: { intentModel: { endpoint: 'http://127.0.0.1:7777', on: false } } });
  assert.equal(changed('do-endpoint', { prefs: { intentModel: { endpoint: 'http://127.0.0.1:7777' } } }), true);
  assert.equal(changed('do-model-name', { prefs: { intentModel: { model: 'qwen3:14b' } } }), true);
  const set = ctx({ prefs: { intentModel: { on: false, endpoint: 'http://127.0.0.1:7777', model: 'qwen3:14b' } } });
  assert.deepEqual(resetFor(D, 'do-endpoint', set), {
    kind: 'prefs',
    prefs: { intentModel: { on: false, endpoint: undefined, model: 'qwen3:14b' } },
  });
});
