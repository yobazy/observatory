import test from 'node:test';
import assert from 'node:assert/strict';
import { gauge } from '../src/nebula/contextGauge.ts';
import { modelName, stripParts } from '../src/nebula/composerStrip.ts';

const ring = (tokens, model = 'claude-opus-5-5') => gauge({ tokens, model, at: 0 });

test('the strip says each mode in its word, and only Run free in the error colour', () => {
  const base = { model: 'opus', effort: 'high', gauge: null };
  assert.deepEqual(stripParts({ ...base, level: 'ask' }).mode, { word: 'Ask me', free: false });
  assert.deepEqual(stripParts({ ...base, level: 'review' }).mode, { word: 'Reviewer approves', free: false });
  assert.deepEqual(stripParts({ ...base, level: 'free' }).mode, { word: 'Run free', free: true });
  assert.equal(stripParts({ ...base, level: null }).mode, null, "a lead's own guard decides, so no word");
});

test('the strip names the model and its effort', () => {
  const parts = (model, effort, ran) => stripParts({ level: 'ask', model, effort, ran, gauge: null }).model;
  assert.equal(parts('claude-opus-5-5', 'high'), 'Opus 5.5 · high');
  assert.equal(parts('sonnet', null), 'Sonnet');
  assert.equal(parts('gpt-5.5', 'xhigh'), 'GPT-5.5 · xhigh');
  assert.equal(parts(null, null), 'Default model');
  assert.equal(parts('default', 'default'), 'Default model', "nebula's 'default' is the CLI's own");
  assert.equal(parts(null, 'low'), 'Default model · low');
});

test('the model the log ran on names the version an alias stands for, keeping a 1M window', () => {
  const parts = (model, ran) => stripParts({ level: 'ask', model, effort: 'max', ran, gauge: null }).model;
  assert.equal(parts('opus', 'claude-opus-5-5'), 'Opus 5.5 · max');
  assert.equal(parts(null, 'claude-fable-5-1'), 'Fable 5.1 · max');
  assert.equal(parts('opus[1m]', 'claude-opus-5-5'), 'Opus 5.5 1M · max');
  assert.equal(parts('opus', null), 'Opus · max');
});

test('model ids read as people say them', () => {
  assert.deepEqual(
    ['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4', 'claude-3-5-sonnet-20241022', 'opus[1m]', 'claude-opus-4-6[1m]', 'gpt-6-astra', 'gpt-5.5-codex', 'grok-4', 'Kimi K2'].map(modelName),
    ['Opus 5.5', 'Haiku 4.5', 'Opus 4', 'Sonnet 3.5', 'Opus 1M', 'Opus 4.6 1M', 'GPT-6-Astra', 'GPT-5.5-Codex', 'grok-4', 'Kimi K2'],
  );
});

test("the strip says how much of the context is left, or what's used when the window isn't known", () => {
  const ctx = (g) => stripParts({ level: 'ask', model: 'opus', effort: null, gauge: g }).context;
  assert.equal(ctx(ring(76_000)), '62% left');
  assert.equal(ctx(ring(200_000)), '0% left');
  assert.equal(ctx(ring(152_000, 'some-local-model')), '152k used');
  assert.equal(ctx(null), null, 'nothing before its first request');
});
