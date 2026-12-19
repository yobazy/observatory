import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { within, RECENT_MS } = await import('../src/nebula/uselog.ts');
const mod = await import('../src/nebula/moments.ts');
const { snapshot, isMarkKey } = mod;

test('a moment keeps only the last minute of events', () => {
  const now = Date.parse('2026-10-18T14:02:11Z');
  const at = (ms, e) => ({ t: new Date(now - ms).toISOString(), e });
  const events = [at(RECENT_MS + 1, 'old'), at(RECENT_MS, 'edge'), at(5000, 'click'), at(0, 'key')];
  assert.deepEqual(within(events, now).map((e) => e.e), ['edge', 'click', 'key']);
});

test('only ⇧⌘M marks a moment', () => {
  const k = (over) => ({ code: 'KeyM', metaKey: true, shiftKey: true, altKey: false, ctrlKey: false, ...over });
  assert.equal(isMarkKey(k()), true);
  assert.equal(isMarkKey(k({ shiftKey: false })), false);
  assert.equal(isMarkKey(k({ altKey: true })), false);
  assert.equal(isMarkKey(k({ code: 'KeyN' })), false);
});

test('the snapshot names what was on screen', () => {
  const s = {
    view: 'sessions',
    link: { state: 'disconnected', reason: 'No nebula daemon is listening.' },
    loaded: true,
    projects: { p1: { id: 'p1', name: 'demo-api' } },
    worktrees: { w1: { id: 'w1', project_id: 'p1', branch: 'fix-login' } },
    agents: {
      a1: { id: 'a1', worktree_id: 'w1', name: 'Fix login', kind: 'claude', status: 'waiting', archived: false },
      a2: { id: 'a2', worktree_id: 'w1', name: 'Old', kind: 'claude', status: 'finished', archived: true },
      a3: { id: 'a3', worktree_id: 'w1', name: 'Docs', kind: 'codex', status: 'running', archived: false },
    },
    terminals: {},
    selectedProject: 'p1',
    selectedSession: { Agent: 'a1' },
    preview: { files: [{ path: '/Users/me/demo-api/mock.html' }], active: 0 },
    notice: null,
    mode: 'dark',
  };
  assert.deepEqual(snapshot(s), {
    view: 'sessions',
    link: { state: 'disconnected', reason: 'No nebula daemon is listening.' },
    loaded: true,
    project: 'demo-api',
    session: { kind: 'agent', id: 'a1', name: 'Fix login', harness: 'claude', status: 'waiting', branch: 'fix-login' },
    pane: 'terminal',
    preview: ['mock.html'],
    notice: null,
    agents: { waiting: 1, running: 1 },
    mode: 'dark',
  });
});

test("the snapshot's pane is what the cards show, not the choice new worktrees start on", async () => {
  const pane = await import('../src/nebula/pane.ts');
  const s = { view: 'sessions', link: { state: 'connected' }, loaded: true, projects: {}, worktrees: {}, agents: {}, terminals: {}, selectedProject: null, selectedSession: null, preview: null, notice: null, mode: 'dark' };
  pane.rememberPaneMode('read');
  assert.equal(snapshot(s).pane, 'read');
  pane.tellShown(() => 'terminal');
  assert.equal(snapshot(s).pane, 'terminal');
  pane.rememberPaneMode('terminal');
  pane.tellShown(() => 'read');
  assert.equal(snapshot(s).pane, 'read');
});

test('a task started from a moment points the agent at it', () => {
  const { momentPrompt } = mod;
  const p = momentPrompt('/m/2026-10-22T19-52-43-529Z', '  copying from the reader is hard ');
  assert.ok(p.startsWith('copying from the reader is hard\n\n'));
  assert.ok(p.includes('/m/2026-10-22T19-52-43-529Z'));
  assert.ok(p.includes('screenshot.png'));
  assert.ok(momentPrompt('/m/x', '').startsWith('Look into what I marked'));
});

test("a moment's task on another machine is pointed at the copy there, and drives the sandbox there", () => {
  const p = mod.momentPrompt('/home/me/.local/share/app/moments/x', 'fix it', false, 'pc');
  assert.ok(p.includes('copied here to pc: /home/me/.local/share/app/moments/x'));
  assert.ok(p.includes("You're on pc, so run `scripts/sandbox.sh up`"));
  assert.ok(!p.includes('scripts/pc up'));
  assert.ok(mod.momentPrompt('/m/x', 'fix it').includes('scripts/pc up'));
});

test('a moment task works in its own worktree and ends in a PR a second agent reviews', () => {
  const p = mod.momentPrompt('/m/x', 'fix it');
  assert.ok(p.indexOf('nebula worktree') < p.indexOf('open a PR'));
  assert.ok(p.includes('nebula spawn "Review PR'));
  assert.ok(p.includes('gh pr merge'));
});

test('a moment task sees the app itself: replay before the fix, screenshots after, on the PC when it answers', () => {
  const p = mod.momentPrompt('/m/moments/2026-10-29T10-00-00-000Z', 'fix it');
  assert.ok(p.includes('scripts/drive replay /m/moments/2026-10-29T10-00-00-000Z'));
  assert.ok(p.includes('scripts/pc up'));
  assert.ok(p.indexOf('scripts/drive replay') < p.indexOf('open a PR'));
});

test('moments started at once get their own worktrees', () => {
  const { momentBranch, momentPrompt } = mod;
  const a = momentBranch('/m/moments/2026-10-22T19-52-43-529Z');
  const b = momentBranch('/m/moments/2026-10-22T19-52-44-001Z/');
  assert.equal(a, 'moment-2026-10-22t19-52-43-529z');
  assert.notEqual(a, b);
  assert.ok(momentPrompt('/m/moments/2026-10-22T19-52-43-529Z', '').includes(`nebula worktree ${a} `));
  assert.ok(momentPrompt('/m/x', '').includes('gh pr list'));
});

test('a moment task goes to the last project picked, else the one you are in', () => {
  const { momentProject } = mod;
  const s = { projects: { p1: {}, p2: {} }, selectedProject: 'p1' };
  assert.equal(momentProject(s), 'p1');
  globalThis.localStorage.getItem = () => 'p2';
  assert.equal(momentProject(s), 'p2');
  globalThis.localStorage.getItem = () => 'gone';
  assert.equal(momentProject(s), 'p1');
  assert.equal(momentProject({ projects: {}, selectedProject: null }), null);
  globalThis.localStorage.getItem = () => null;
});

test('boxes drawn on a moment keep whole screenshot pixels, whichever way they were dragged', () => {
  const box = (from, to) => ({ kind: 'box', color: '#f0603c', from, to });
  assert.deepEqual(mod.marksOf([box({ x: 300.4, y: 80.6 }, { x: 10.2, y: 20 }), box({ x: 0, y: 0 }, { x: 5, y: 5 })]), [
    { x: 10, y: 20, w: 290, h: 61 },
    { x: 0, y: 0, w: 5, h: 5 },
  ]);
});

test("a boxed moment's task looks at marked.png first", () => {
  const plain = mod.momentPrompt('/m/x', '');
  assert.ok(plain.includes('look at screenshot.png') && !plain.includes('marked.png'));
  const p = mod.momentPrompt('/m/x', '', true);
  assert.ok(p.startsWith('Look into what I boxed'));
  assert.ok(p.includes('look at marked.png, where I boxed what I mean'));
});

test("a moment without a picture sends its task to the window's text", () => {
  const p = mod.momentPrompt('/m/x', 'fix it', false, null, false);
  assert.ok(!p.includes('look at screenshot.png'));
  assert.ok(p.includes("there's no screenshot"));
});

test('what the pointer was on reads as its tag, classes and words', () => {
  const el = (tagName, attrs, textContent = '') => ({ tagName, textContent, getAttribute: (k) => attrs[k] ?? null });
  assert.equal(mod.describe(el('PRE', { class: 'qa-detail' }, ' Bash command\n\ncd /x ')), 'pre.qa-detail "Bash command cd /x"');
  assert.equal(mod.describe(el('BUTTON', { 'aria-label': 'Send' }, 'ignored')), 'button "Send"');
  assert.equal(mod.describe(el('DIV', {})), 'div');
});

test('marking a lot of moments starts two tasks at once, and the rest wait without holding up other work', async () => {
  const { MOMENTS_LANE } = await import('../src/nebula/newTask.ts');
  const { newTaskBatch } = await import('../src/nebula/batch.ts');
  const { laneCapper, nextLaunchable } = await import('../src/nebula/launchOrder.ts');
  const moment = (n) => newTaskBatch({ text: `m${n}`, projectId: 'p1', worktreeId: 'w1', lane: MOMENTS_LANE }, {}, `b${n}`).tasks[0];
  const other = newTaskBatch({ text: 'other', projectId: 'p1' }, {}, 'b9').tasks[0];
  const limits = { globalCap: 4, laneCap: laneCapper({}) };
  const tasks = [moment(1), moment(2), moment(3), other];
  assert.deepEqual(nextLaunchable(tasks, {}, limits).map((t) => t.text), ['m1', 'm2', 'other']);
  // One finishes its turn: the third goes.
  const at = (t, agentId) => ({ ...t, state: 'launched', agentId, launchedAt: 0 });
  const agents = { a1: { id: 'a1', status: 'finished' }, a2: { id: 'a2', status: 'running' } };
  assert.deepEqual(nextLaunchable([at(tasks[0], 'a1'), at(tasks[1], 'a2'), tasks[2]], agents, limits).map((t) => t.text), ['m3']);
});

test("an open dialog's text is kept however long the page is, and so is a long chat's end", async () => {
  const { TEXT_MAX, cutMiddle, fitText } = await import('../src/nebula/momentText.ts');
  const page = `sidebar ${'x'.repeat(20_000)} Do you want to proceed?`;
  const t = fitText(['Palette: go to Settings', ' '], page);
  assert.ok(t.length <= TEXT_MAX);
  assert.ok(t.startsWith('Open over the app:\nPalette: go to Settings'));
  assert.ok(t.includes('sidebar') && t.endsWith('Do you want to proceed?'));
  const long = fitText(['d'.repeat(50_000)], page);
  assert.ok(long.length <= TEXT_MAX && long.endsWith('Do you want to proceed?'));
  assert.equal(fitText([], 'short'), 'short');
  assert.equal(cutMiddle('y'.repeat(100), 30).length, 30);
});

test('marking again with the card up still goes back to where you were typing', () => {
  const { focusBack } = mod;
  const first = focusBack('terminal', { page: 'body', inCard: false, kept: null });
  assert.equal(first, 'terminal');
  assert.equal(focusBack('body', { page: 'body', inCard: false, kept: first }), 'terminal');
  assert.equal(focusBack('note', { page: 'body', inCard: true, kept: first }), 'terminal');
  assert.equal(focusBack('chat', { page: 'body', inCard: false, kept: first }), 'chat', 'you moved on in between');
});

test("a moment's cut-short launch isn't taken for another moment's thread, note or not", async () => {
  const { reconcile } = await import('../src/nebula/batch.ts');
  const dir = (stamp) => `/Users/me/Library/Application Support/dev.bazil.observatory/moments/${stamp}`;
  for (const [note, machine] of [['', null], ['', 'pc'], ['fix it', null]]) {
    const older = mod.momentPrompt(dir('2026-12-18T08-00-00-000Z'), note, true, machine);
    const prompt = mod.momentPrompt(dir('2026-12-19T08-23-55-815Z'), note, true, machine);
    const thread = (text) => ({ a1: { id: 'a1', worktree_id: 'w1', recent_prompts: [{ text }] } });
    const task = { id: 't', state: 'launching', prompt, launchingAt: 0 };
    assert.equal(reconcile(task, thread(older), new Set(), 1000), null);
    assert.equal(reconcile(task, thread(prompt), new Set(), 1000).agentId, 'a1');
  }
});
