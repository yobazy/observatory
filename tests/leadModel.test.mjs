import test from 'node:test';
import assert from 'node:assert/strict';
import { leadAgents, leadRunOf, leadRunWords, newLeadRun, sameRun } from '../src/nebula/leadModel.ts';
import { startLeadThread } from '../src/nebula/lead.ts';

test('a lead can run on Claude or Codex, when Settings has them on, and on no agent whose replies the app can’t act on', () => {
  assert.deepEqual(leadAgents({}), ['claude']);
  assert.deepEqual(leadAgents({ codex_enabled: true, cursor_enabled: true, opencode_enabled: true }), ['claude', 'codex']);
  assert.deepEqual(leadAgents({ claude_enabled: false, codex_enabled: true }), ['codex']);
});

test('a new lead runs on the agent new tasks start with, when it can lead: Claude on opus, Codex on its own default', () => {
  assert.deepEqual(newLeadRun({}), { kind: 'claude', model: 'opus' });
  assert.deepEqual(newLeadRun({ codex_enabled: true, quick_prompt_kind: 'codex' }), { kind: 'codex', model: '' });
  assert.deepEqual(newLeadRun({ cursor_enabled: true, quick_prompt_kind: 'cursor' }), { kind: 'claude', model: 'opus' });
  assert.deepEqual(newLeadRun({ claude_enabled: false, codex_enabled: true }), { kind: 'codex', model: '' });
});

test('a lead saved before its agent was kept goes by its thread’s, else Claude', () => {
  assert.deepEqual(leadRunOf({ model: 'sonnet' }), { kind: 'claude', model: 'sonnet' });
  assert.deepEqual(leadRunOf({ model: '' }, 'codex'), { kind: 'codex', model: '' });
  assert.deepEqual(leadRunOf({ model: ' ' }, 'cursor'), { kind: 'claude', model: 'opus' });
  assert.deepEqual(leadRunOf({ kind: 'codex', model: 'gpt-6.3-astra', effort: 'high' }, 'claude'), { kind: 'codex', model: 'gpt-6.3-astra', effort: 'high' });
  assert.ok(sameRun({ kind: 'claude', model: 'opus' }, { kind: 'claude', model: 'opus', effort: undefined }));
  assert.ok(!sameRun({ kind: 'claude', model: 'opus' }, { kind: 'claude', model: 'opus', effort: 'max' }));
});

test('what a lead runs on is said with its agent', () => {
  assert.equal(leadRunWords({ kind: 'claude', model: 'opus' }), 'Claude · Opus');
  assert.equal(leadRunWords({ kind: 'codex', model: '' }), 'Codex · Default model');
});

test('a Codex lead with no model picked starts on Codex’s own, never on opus', async () => {
  const models = [];
  const deps = { create: async (_prompt, model) => (models.push(model), 'lead-1'), save: () => {} };
  assert.deepEqual(await startLeadThread('p', { kind: 'codex', model: '', notes: 'n.md' }, deps), { agentId: 'lead-1', kind: 'codex', model: '', notes: 'n.md' });
  assert.deepEqual(models, ['']);
});
