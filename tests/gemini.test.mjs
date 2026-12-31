import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiTask, homeAgent, isGeminiAgent, transcriptKind } from '../src/nebula/gemini.ts';
import { launchFor } from '../src/nebula/startModel.ts';
import { createAgentFields } from '../src/nebula/launch.ts';
import { modelName } from '../src/nebula/composerStrip.ts';
import { leadAgents, leadRunWords } from '../src/nebula/leadModel.ts';
import { kept } from '../src/nebula/newTask.ts';
import { providerName } from '../src/nebula/planLimits.ts';

const row = { program: 'agy', prompt_flag: '--prompt-interactive', model_flag: '--model',
  model_default: 'neon', models: [{ id: 'neon', hint: 'Gemini Neon' }, { id: 'carbon' }] };
const settings = (changes = {}) => ({ harnesses: { gemini: { ...row, ...changes } } });
const preset = { name: 'Gemini', kind: 'custom', custom_harness: 'gemini' };
const review = { name: 'Review', kind: 'claude' };

test('the target must have an enabled interactive CLI, even with the old plain preset', () => {
  for (const target of [null, {}, settings({ program: ' ' }), settings({ enabled: false }), settings({ prompt_flag: '--prompt' })]) {
    assert.deepEqual(geminiTask(target, [preset, review]), { presets: [review], agent: null, models: [] });
  }
});

test('the Gemini choice can launch without presets and passes a per-task model to the daemon', () => {
  const { agent, models } = geminiTask(settings(), []);
  assert.deepEqual(agent, { ...preset, model: 'neon' });
  assert.deepEqual(models, [{ id: 'neon', label: 'Neon' }, { id: 'carbon', label: 'carbon' }]);
  const launch = launchFor(agent.kind, settings(), agent, { model: 'carbon' });
  assert.equal(createAgentFields(agent.kind, launch).model, 'carbon');
  assert.deepEqual(launchFor(agent.kind, settings(), agent), { model: 'neon', effort: null });
});

test('a plain preset appears once and keeps its model, a named workflow stays intact', () => {
  const pinned = { ...preset, model: 'carbon' };
  const task = geminiTask(settings({ prompt_flag: '-i' }), [review, pinned]);
  assert.deepEqual(task.presets, [pinned, review]);
  assert.equal(task.agent, task.presets[0]);
  for (const custom of [{ ...preset, prefix: 'Review' }, { ...review, name: 'Gemini' }]) {
    assert.deepEqual(geminiTask(settings(), [custom]), { presets: [custom], agent: null, models: [] });
  }
});

test('ignore malformed and duplicate models and leave the CLI in charge with no model flag', () => {
  const task = geminiTask(settings({ models: [null, {}, { id: ' ' }, ...row.models, ...row.models] }), []);
  assert.equal(task.models.length, 2);
  const cli = geminiTask(settings({ model_flag: null }), []);
  assert.deepEqual(cli.models, []);
  assert.equal(cli.agent.model, null);
});

test('Home offers Gemini next to built-ins and carries the target harness and model to Start', () => {
  const builtin = { kind: 'codex', picked: { model: 'gpt', effort: 'high' } };
  const args = [['codex'], builtin, 'codex'];
  const menu = homeAgent(settings(), ...args);
  assert.deepEqual(menu.kinds, ['codex', 'custom']);
  assert.equal(menu.preset, undefined);
  assert.deepEqual(menu.model, builtin.picked);
  const gemini = homeAgent(settings(), ['codex'], builtin, 'custom', 'carbon');
  assert.equal(gemini.kind, 'custom');
  assert.equal(gemini.preset.custom_harness, 'gemini');
  assert.deepEqual(gemini.model, { model: 'carbon' });
  const changed = homeAgent(settings({ models: [{ id: 'neon' }] }), ['codex'], builtin, 'custom', 'carbon');
  assert.deepEqual(changed.model, { model: 'neon' });
  const away = homeAgent(null, ['codex'], builtin, 'custom');
  assert.equal(away.blocked, true);
  assert.deepEqual(away.kinds, ['codex']);
});

test('Gemini helpers identify Antigravity threads, format models, enable leads, queue presets and name usage', () => {
  const gem = { kind: 'custom', custom_harness: 'gemini' };
  const other = { kind: 'custom', custom_harness: 'other' };
  assert.equal(isGeminiAgent(gem), true);
  assert.equal(isGeminiAgent(other), false);
  assert.equal(transcriptKind(gem), 'gemini');
  assert.equal(transcriptKind({ kind: 'claude', custom_harness: null }), 'claude');

  assert.equal(modelName('gemini-4-neon-medium'), 'Neon (Medium)');
  assert.equal(modelName('gemini-4-carbon-xhigh'), 'Carbon (XHigh)');
  assert.equal(modelName('gemini-pro-orchestrator-neon'), 'Orchestrator (Neon)');

  assert.deepEqual(leadAgents(settings()), ['claude', 'custom']);
  assert.deepEqual(leadAgents({}), ['claude']);
  assert.equal(leadRunWords({ kind: 'custom', model: 'gemini-4-neon-medium' }), 'Gemini · Neon (Medium)');

  const queued = kept({ text: 'Fix', projectId: 'p1', kind: 'custom', preset });
  assert.deepEqual(queued.preset, preset);
  assert.equal(providerName('gemini'), 'Gemini');
});
