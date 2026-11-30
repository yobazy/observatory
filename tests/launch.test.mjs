import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { LAUNCH, buildArgs, createAgentFields, needsPlanPostfix, markCreated, createdWorktrees, shouldPreflight } =
  await import('../src/nebula/launch.ts');

// Every kind types.ts knows, written out so a new one fails here until it has a row.
const KINDS = ['claude', 'codex', 'cursor', 'pi', 'muse', 'grok', 'open_code', 'custom'];

test('every agent kind has one complete row', () => {
  assert.deepEqual(Object.keys(LAUNCH).sort(), [...KINDS].sort());
  for (const kind of KINDS) {
    const s = LAUNCH[kind];
    assert.equal(s.kind, kind);
    for (const key of ['bin', 'modelFlag', 'effort', 'efforts', 'planArgs', 'prompt', 'separator', 'prefillFlag', 'permissions', 'preflightTrust', 'nebula']) {
      assert.ok(key in s, `${kind} lacks ${key}`);
    }
    assert.ok(['argv', 'flag', 'stdin', 'typed'].includes(s.prompt.mode), kind);
    if (s.prompt.mode === 'flag') assert.ok(s.prompt.flag, `${kind} passes its prompt by a flag it doesn't name`);
    if (s.effort) assert.ok(s.efforts.length > 0, `${kind} has an effort flag but no levels`);
    assert.ok(Array.isArray(s.permissions.auto) && Array.isArray(s.permissions.readOnly));
  }
});

test('Claude gets model, effort, native plan mode and its prompt after --', () => {
  assert.deepEqual(buildArgs('claude', { model: 'opus', effort: 'high', plan: true, prompt: '-fix the bug' }), [
    'claude', '--model', 'opus', '--effort', 'high', '--permission-mode', 'plan', '--', '-fix the bug',
  ]);
});

test('Codex sets effort as config and takes a bare prompt', () => {
  assert.deepEqual(buildArgs('codex', { model: 'gpt-5', effort: 'low', prompt: 'go' }), [
    'codex', '--model', 'gpt-5', '-c', 'model_reasoning_effort=low', 'go',
  ]);
});

test('a prompt passed by flag, and an effort the CLI does not list, left out', () => {
  assert.deepEqual(buildArgs('open_code', { effort: 'high', prompt: 'hi' }), ['opencode', '--prompt', 'hi']);
  assert.deepEqual(buildArgs('claude', { effort: 'ludicrous' }), ['claude']);
});

test('plan mode and a read-only preset do not repeat the same flags', () => {
  assert.deepEqual(buildArgs('claude', { plan: true, permissions: 'readOnly' }), ['claude', '--permission-mode', 'plan']);
  assert.deepEqual(buildArgs('claude', { permissions: 'auto', prefill: 'draft' }), [
    'claude', '--dangerously-skip-permissions', '--prefill', 'draft',
  ]);
});

test('a typed-prompt or custom CLI gets no prompt argument', () => {
  assert.deepEqual(buildArgs('muse', { prompt: 'hello' }), ['muse']);
  assert.deepEqual(buildArgs('custom', { model: 'x', prompt: 'hello' }), []);
});

test('CreateAgent gets model and effort, and names what nebula cannot pass yet', () => {
  assert.deepEqual(createAgentFields('claude', { model: ' opus ', effort: 'high', plan: true }), {
    model: 'opus', effort: 'high', unsent: ['plan mode'],
  });
  assert.deepEqual(createAgentFields('cursor', { effort: 'high', permissions: 'auto' }), {
    model: null, effort: 'high', unsent: ['effort', 'permissions'],
  });
  assert.deepEqual(createAgentFields('codex', { plan: true }), { model: null, effort: null, unsent: [] });
});

test('the plan-and-stop postfix stays until nebula passes launch args', () => {
  assert.equal(needsPlanPostfix('claude'), true);
  assert.equal(needsPlanPostfix('claude', true), false);
  assert.equal(needsPlanPostfix('codex', true), true);
});

test('trust is pre-accepted only when on, for a worktree the app made, and a CLI with a known step', () => {
  store.clear();
  markCreated('w1');
  markCreated('w2');
  markCreated('w1');
  assert.deepEqual(createdWorktrees(), ['w2', 'w1']);
  assert.equal(shouldPreflight('claude', 'w1', true), 'claude-json');
  assert.equal(shouldPreflight('codex', 'w2', true), 'codex-toml');
  assert.equal(shouldPreflight('claude', 'w1', false), null);
  assert.equal(shouldPreflight('claude', 'main-checkout', true), null);
  assert.equal(shouldPreflight('pi', 'w1', true), null);
});

test('the created list survives bad storage and keeps the newest 500', () => {
  store.set('observatory.createdWorktrees', '{oops');
  assert.deepEqual(createdWorktrees(), []);
  store.clear();
  for (let i = 0; i < 505; i++) markCreated(`w${i}`);
  const ids = createdWorktrees();
  assert.equal(ids.length, 500);
  assert.equal(ids[0], 'w5');
  assert.equal(ids.at(-1), 'w504');
});
