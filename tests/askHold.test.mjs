// A Claude thread whose question is on screen while nebula has it working, or
// finished: held
// as waiting on you (askHold.ts, holds.ts) until the question goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const w = (globalThis.__asks = { screen: [], announced: [] });
const js = (code) => ({ url: `data:text/javascript,${encodeURIComponent(`const w = globalThis.__asks; ${code}`)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './client') return js('export const statusChanged = (a, from) => void w.announced.push([from, a.status]);');
    if (spec === './notify') return js('export const updateBadge = () => {};');
    if (spec === './screen') return js('export const readScreen = async () => w.screen;');
    return next(/^\.\/[^.]+$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { noteScreen } = await import('../src/nebula/askHold.ts');
const { held, promptAnswered, waitSeen } = await import('../src/nebula/holds.ts');
const { getState, setState } = await import('../src/nebula/store.ts');

const card = readFileSync(new URL('./fixtures/claude-ask/several.txt', import.meta.url), 'utf8').split('\n');
const idle = ['● Done.', '─'.repeat(40), '❯ ', '─'.repeat(40)];
const row = (over) => {
  const a = held({ id: 'A', name: 'Plan', kind: 'claude', session_id: 's', status: 'running', status_changed_at: 100, alive: true, archived: false, worktree_id: 'W', ...over });
  setState((s) => ({ agents: { ...s.agents, A: a } }));
};
const now = () => getState().agents.A;
const look = (lines) => ((w.screen = lines), noteScreen(now(), lines));
test.beforeEach(() => {
  setState({ asks: {}, agents: {} });
  w.announced.length = 0;
  row({});
});

test("a working thread's question makes it wait on you, through the daemon's news, until it's gone", async () => {
  assert.equal(await look(card), false);
  assert.equal(now().status, 'needs_feedback');
  row({ status_changed_at: 200 });
  row({ status: 'needs_feedback', status_changed_at: 300 });
  row({ status_changed_at: 400 });
  assert.equal(now().status, 'needs_feedback');
  assert.deepEqual(w.announced, [['running', 'needs_feedback']]);
  await look(idle);
  assert.equal(now().status, 'running');
  assert.deepEqual(getState().asks, {});
});

test('answered from the app, or its turn over, it stops waiting', async () => {
  await look(card);
  promptAnswered(now());
  assert.equal(now().status, 'running');
  row({ status_changed_at: 200 });
  assert.equal(now().status, 'running');
  await look(card);
  row({ status: 'finished', status_changed_at: 300 });
  assert.equal(now().status, 'finished');
  row({ status_changed_at: 400 });
  assert.equal(now().status, 'running');
});

test('a question gone at the second look, or that nebula has as waiting by then, is looked at again', async () => {
  w.screen = idle;
  assert.equal(await noteScreen(now(), card), true);
  assert.equal(now().status, 'running');
  w.screen = card;
  const looking = noteScreen(now(), card);
  row({ status: 'needs_feedback', status_changed_at: 200 });
  waitSeen('A', 200);
  row({ status: 'needs_feedback', status_changed_at: 200 });
  assert.equal(await looking, true);
  assert.deepEqual(getState().asks, {});
});

test("a usage limit's menu that comes up in the question's place lets it go, for limits.ts to hold", async () => {
  const menu = ['─'.repeat(40), '  What do you want to do?', '', '  ❯ 1. Stop and wait for limit to reset', '    2. Switch to usage credits', '', '  Enter to confirm · Esc to cancel'];
  await look(card);
  assert.equal(now().status, 'needs_feedback');
  await look(menu);
  assert.deepEqual([now().status, getState().asks], ['running', {}]);
  // A real question that comes after it is held again.
  await look(card);
  assert.equal(now().status, 'needs_feedback');
});

// Claude Code's prompt for a command the scope guard asks about.
const rule = '─'.repeat(60);
const permission = [rule, ' Bash command', ' Run shell command', '', ' ls ~/other', '', ' Hook PreToolUse:Bash requires confirmation for this command:', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel', `${rule} Site ─`];

test("a finished thread's prompt makes it wait on you, though another agent it ran finishes too, until it's gone", async () => {
  row({ status: 'finished', status_changed_at: 200 });
  await look(permission);
  assert.equal(now().status, 'needs_feedback');
  row({ status: 'finished', status_changed_at: 300 });
  assert.equal(now().status, 'needs_feedback');
  await look(idle);
  assert.equal(now().status, 'finished');
  assert.deepEqual(getState().asks, {});
  // It finished before it asked: that isn't told a second time.
  assert.deepEqual(w.announced, [['finished', 'needs_feedback']]);
});

test("a finished thread's prompt answered from the app goes back to finished, since no news would end a working", async () => {
  row({ status: 'finished', status_changed_at: 200 });
  await look(permission);
  promptAnswered(now());
  assert.equal(now().status, 'finished');
});

test('a finished thread whose reply only ends on a question is left finished', async () => {
  row({ status: 'finished', status_changed_at: 200 });
  await look(['● Do you want to proceed?', '  1. Yes', '  2. No', '', ...idle.slice(1)]);
  assert.equal(now().status, 'finished');
});
