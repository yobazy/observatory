import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockWords, summaryFor } from '../src/nebula/settingsSummary.ts';
import { SETTINGS_NAV } from '../src/nebula/settingsRows.ts';

/** Nothing set anywhere: a fresh install with no projects. */
const fresh = { settings: {}, projects: [], cards: {}, agents: {}, update: { kind: 'idle' }, metricsHub: null, experimental: [] };
const at = (state) => ({ ...fresh, ...state });

test('Appearance says the theme, the light or dark it follows, and the terminal size', () => {
  assert.equal(summaryFor('Appearance', {}, fresh), 'Night watch theme, light or dark with the system; terminal text at 13 pt.');
  assert.equal(
    summaryFor('Appearance', { look: 'ember', mode: 'light', terminalFontSize: 15 }, fresh),
    'Ember theme, always light; terminal text at 15 pt.',
  );
});

test('Sessions says when idle sessions stop, whether safe threads close, and whether worktrees clean up', () => {
  assert.equal(
    summaryFor('Sessions', {}, fresh),
    'Idle sessions stop after 5 minutes; safe threads close after a day; worktrees stay until you remove them.',
  );
  assert.equal(
    summaryFor('Sessions', { autoCloseSafe: false, cleanup: { on: true } }, at({ settings: { session_idle_timeout: 'off' } })),
    'Idle sessions keep running; finished threads stay open; old worktrees remove themselves.',
  );
  assert.equal(
    summaryFor('Sessions', {}, at({ settings: { session_idle_timeout: '1h' } })),
    'Idle sessions stop after an hour; safe threads close after a day; worktrees stay until you remove them.',
  );
});

test('Reading & previews says how replies read and where previews open', () => {
  assert.equal(summaryFor('Reading & previews', {}, fresh), 'Replies read as a chat in medium text; previews open over the terminal.');
  assert.equal(
    summaryFor('Reading & previews', { chatBubbles: false, readerText: 'large', previewPlacement: 'beside' }, fresh),
    'Replies read as a transcript in large text; previews open beside the terminal.',
  );
  assert.equal(
    summaryFor('Reading & previews', { readDetail: 'thinking' }, fresh),
    'Replies read as a chat in medium text, with thinking open; previews open over the terminal.',
  );
  assert.equal(
    summaryFor('Reading & previews', { chatBubbles: false, readerText: 'large', previewPlacement: 'beside', readDetail: 'verbose' }, fresh),
    'Replies read as a transcript in large text, with every step open; previews open beside the terminal.',
  );
});

test('Dispatch & automations says what starts tasks, or how many sessions work at once, and which model passes are on', () => {
  assert.equal(
    summaryFor('Dispatch & automations', {}, fresh),
    'Tasks start while their machine has room; triage, the check before done and parking are off.',
  );
  assert.equal(
    summaryFor('Dispatch & automations', { dispatchCap: 1, reviewOn: true }, fresh),
    'Up to 1 session works at once on each machine; the check before done is on.',
  );
  assert.equal(
    summaryFor('Dispatch & automations', { dispatchCap: 6, triageOn: true, reviewOn: true, parkOn: true }, fresh),
    'Up to 6 sessions work at once on each machine; triage, the check before done and parking are on.',
  );
});

test('Agents says what new tasks start with, on which model, and where', () => {
  assert.equal(summaryFor('Agents', {}, fresh), "New tasks start with Claude on its default model, on the project's main branch.");
  assert.equal(
    summaryFor('Agents', {}, at({ settings: { quick_prompt_kind: 'opencode', opencode_model: 'kimi-k2', quick_prompt_new_worktree: true } })),
    'New tasks start with OpenCode on kimi-k2, each on a fresh worktree.',
  );
});

test('Quick commands counts them, says who they are for, and names the first', () => {
  assert.equal(summaryFor('Quick commands', {}, fresh), '2 quick commands, for every project; the first is “Run the tests and fix what fails”.');
  assert.equal(summaryFor('Quick commands', { quickCommands: [] }, fresh), 'No quick commands yet: add a prompt you send often.');
  const list = [
    { id: 'a', name: 'Ship it after the checks pass and the reviewer says yes', kind: 'prompt', text: 'ship', project: 'p1' },
    { id: 'b', name: 'Status', kind: 'terminal', text: 'git status' },
    { id: 'c', name: 'Deploy', kind: 'prompt', text: 'deploy', project: 'p2' },
  ];
  assert.equal(
    summaryFor('Quick commands', { quickCommands: list }, fresh),
    '3 quick commands, 2 for one project; the first is “Ship it after the checks pass and the r…”.',
  );
});

test('Leads counts the projects with a lead and how many run, and says how the top lead is', () => {
  assert.equal(summaryFor('Leads', {}, fresh), "No project has a lead yet; the top lead isn't started.");
  const lead = (agentId) => ({ lead: { agentId } });
  const state = at({
    projects: ['p1', 'p2', 'p3'],
    cards: { p1: lead('l1'), p2: lead('l2'), gone: lead('l9') },
    agents: { l1: { archived: false }, l2: { archived: true }, top: { archived: false } },
  });
  assert.equal(summaryFor('Leads', { topLead: { agentId: 'top', model: 'opus', notes: '' } }, state), '2 projects have a lead, 1 running; the top lead is running.');
  assert.equal(
    summaryFor('Leads', { topLead: { agentId: 'old', model: 'opus', notes: '' } }, at({ ...state, cards: { p1: lead('l1') } })),
    '1 project has a running lead; the top lead is stopped.',
  );
});

test('Projects counts them and says the default permissions and care', () => {
  assert.equal(summaryFor('Projects', {}, fresh), 'No projects yet; unless one says otherwise, threads ask before tool calls with standard care.');
  assert.equal(
    summaryFor('Projects', { permissionsDefault: 'free', careDefault: 'careful' }, at({ projects: ['p1'] })),
    '1 project; unless one says otherwise, threads run free with careful care.',
  );
  assert.equal(
    summaryFor('Projects', { permissionsDefault: 'review' }, at({ projects: ['p1', 'p2'] })),
    '2 projects; unless one says otherwise, threads have a reviewer approve tool calls with standard care.',
  );
});

test('Machines names the other machines and where new tasks run first', () => {
  assert.equal(summaryFor('Machines', {}, fresh), 'Just this Mac; add a machine to run tasks on it too.');
  const machineList = [
    { name: 'pc', url: 'https://pc.example.ts.net:7443' },
    { name: 'mini', url: 'https://mini.example.ts.net:7443' },
  ];
  assert.equal(summaryFor('Machines', { machineList }, fresh), "This Mac, pc and mini; new tasks run on pc when it's reachable.");
  assert.equal(summaryFor('Machines', { machineList, newTasksRunOn: 'mini' }, fresh), "This Mac, pc and mini; new tasks run on mini when it's reachable.");
  assert.equal(summaryFor('Machines', { machineList, newTasksRunOn: 'here' }, fresh), "This Mac, pc and mini; new tasks run on this Mac when it's reachable.");
  const four = [...machineList, { name: 'studio', url: 'https://studio.example.ts.net' }, { name: 'nas', url: 'https://nas.example.ts.net' }];
  assert.equal(summaryFor('Machines', { machineList: four }, fresh), "This Mac, pc, mini and 2 more; new tasks run on pc when it's reachable.");
});

test('Updates says they ask first, and where the last check stands', () => {
  assert.equal(summaryFor('Updates', {}, fresh), 'Updates ask before they download; checked every few hours.');
  assert.equal(summaryFor('Updates', {}, at({ update: { kind: 'available', version: '0.52.0', notes: [] } })), 'Updates ask before they download; 0.52.0 is available.');
  assert.equal(summaryFor('Updates', {}, at({ update: { kind: 'preparing', version: '0.52.0', notes: [] } })), 'Updates ask before they download; restarting into 0.52.0.');
  assert.equal(
    summaryFor('Updates', {}, at({ update: { kind: 'ready', version: '0.52.0', notes: [] } })),
    'Updates ask before they download; 0.52.0 is installed and waiting.',
  );
  assert.equal(summaryFor('Updates', {}, at({ update: { kind: 'current' } })), "Updates ask before they download; you're on the latest version.");
  assert.equal(summaryFor('Updates', {}, at({ update: { kind: 'error', message: 'offline' } })), 'Updates ask before they download; the last check failed.');
});

test('Notifications says whether chimes play and when it is quiet, in 12-hour times', () => {
  assert.equal(summaryFor('Notifications', {}, fresh), 'Notifications are on with chimes; quiet from 10 PM to 8 AM.');
  assert.equal(
    summaryFor('Notifications', { sounds: false, quietFrom: '22:30', quietTo: '07:00', quietDays: [1, 2, 3, 4, 5] }, fresh),
    'Notifications are on without chimes; quiet from 10:30 PM to 7 AM on weekdays.',
  );
  assert.equal(
    summaryFor('Notifications', { quietDays: [1, 3, 5] }, fresh),
    'Notifications are on with chimes; quiet from 10 PM to 8 AM on Mon, Wed, Fri.',
  );
  assert.equal(summaryFor('Notifications', { quietHours: false }, fresh), 'Notifications are on with chimes, and no quiet hours.');
});

test('Notifications writes quiet hours on a 24-hour clock when the Mac does, as the day strip under it does', () => {
  assert.equal(
    summaryFor('Notifications', { quietFrom: '22:30', quietTo: '07:00' }, at({ h24: true })),
    'Notifications are on with chimes; quiet from 22:30 to 07:00.',
  );
});

test('a clock time reads as 12-hour, with midnight and noon as 12', () => {
  assert.deepEqual(['00:00', '07:30', '12:00', '13:05', '22:00'].map(clockWords), ['12 AM', '7:30 AM', '12 PM', '1:05 PM', '10 PM']);
});

test('Privacy says where workflow metrics go and whether the usage log is on', () => {
  assert.equal(summaryFor('Privacy', {}, fresh), 'Workflow metrics, never what you type, stay on this machine; the usage log is off.');
  assert.equal(
    summaryFor('Privacy', { keepUseLog: true }, at({ metricsHub: 'pc' })),
    'Workflow metrics, never what you type, go to pc; the usage log is on.',
  );
  assert.equal(summaryFor('Privacy', { keepMetrics: false }, at({ metricsHub: 'pc' })), 'Workflow metrics are off; the usage log is off.');
});

test('Shortcuts says the hotkeys that work from any app', () => {
  assert.equal(summaryFor('Shortcuts', {}, fresh), 'From any app, ⌃⌥Space opens Quick entry and ⌃⌥N starts a task; ⌘K finds anything here.');
  assert.equal(summaryFor('Shortcuts', { quickEntry: 'off', quickCapture: 'Command+Shift+Space' }, fresh), 'From any app, ⇧⌘Space starts a task; ⌘K finds anything here.');
  assert.equal(summaryFor('Shortcuts', { quickEntry: 'off', quickCapture: 'off' }, fresh), 'No hotkeys from other apps; ⌘K finds anything here.');
});

test('Experimental names the switches that are on', () => {
  assert.equal(summaryFor('Experimental', {}, fresh), 'Nothing experimental is on.');
  assert.equal(summaryFor('Experimental', {}, at({ experimental: ['Remember harness'] })), 'Remember harness is on.');
});

test('every tab in the list has a sentence under 120 characters, untouched and with everything set', () => {
  const busy = {
    look: 'ember', mode: 'black', terminalFontSize: 18, autoCloseSafe: false, cleanup: { on: true }, chatBubbles: false,
    readerText: 'small', previewPlacement: 'beside', dispatchCap: 12, triageOn: true, reviewOn: true, parkOn: true,
    quickCommands: [{ id: 'a', name: 'x'.repeat(80), kind: 'prompt', text: 'x', project: 'p' }, { id: 'b', name: 'y', kind: 'prompt', text: 'y' }],
    topLead: { agentId: 'top', model: 'opus', notes: '' }, permissionsDefault: 'review', careDefault: 'careful',
    machineList: [1, 2, 3, 4].map((i) => ({ name: `machine-number-${i}`, url: `https://m${i}.example.ts.net` })),
    newTasksRunOn: 'machine-number-4', sounds: false, quietFrom: '23:45', quietTo: '06:15',
    quietDays: [1, 3, 5], keepUseLog: true, quickEntry: 'Control+Alt+Shift+Command+Space', quickCapture: 'Control+Alt+Shift+Command+N',
  };
  const state = at({
    settings: { session_idle_timeout: '30m', quick_prompt_kind: 'claude', claude_model: 'claude-opus-5-5[1m]', quick_prompt_new_worktree: true },
    projects: ['p1', 'p2'], cards: { p1: { lead: { agentId: 'l1' } }, p2: { lead: { agentId: 'l2' } } }, agents: { l1: { archived: false } },
    update: { kind: 'downloading', version: '10.120.3', notes: [], percent: 40 }, metricsHub: 'a-long-machine-name', experimental: ['Remember harness'],
  });
  for (const { tabs } of SETTINGS_NAV)
    for (const tab of tabs)
      for (const [prefs, s] of [[{}, fresh], [busy, state]]) {
        const line = summaryFor(tab, prefs, s);
        assert.ok(line.length > 0 && line.length < 120, `${tab}: ${line} (${line.length})`);
      }
});

test('n8n says whether it is connected, to where, and how many workflows it read', () => {
  assert.equal(summaryFor('n8n', {}, fresh), 'Not connected to n8n; connect it to see your pipelines.');
  const instance = { id: 'pc', baseUrl: 'https://pc.example.ts.net', addedAt: 0, health: 'ok', checkedAt: 0 };
  const snapshot = { id: 'pc', baseUrl: instance.baseUrl, health: 'ok', checkedAt: 0, readAt: 0, retryAt: null, workflows: [{ id: 'w', name: 'w', on: true, hasWebhook: false, executions: [] }] };
  assert.equal(summaryFor('n8n', {}, at({ n8n: { instance, snapshot, now: 120_000 } })), 'Connected to pc.example.ts.net · 1 workflow · checked 2 min ago');
});
