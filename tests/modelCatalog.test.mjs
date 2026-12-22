import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeOptions, codexOptions, currentModel, fallbackModels, matchesModel } from '../src/nebula/modelCatalog.ts';

const models = [
  { id: 'opus', resolved: 'claude-opus-5-6', name: 'Opus 5.6' },
  { id: 'claude-opus-5-5', resolved: 'claude-opus-5-5', name: 'Opus 5.5' },
  { id: 'claude-haiku-4-5-20251001', resolved: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5' },
];

test('a thread is on the version its log says, before the name it was started with', () => {
  const on = (ran, asked) => currentModel(models, ran, asked)?.name ?? null;
  assert.equal(on('claude-opus-5-6', 'opus'), 'Opus 5.6');
  assert.equal(on('claude-opus-5-5', 'opus'), 'Opus 5.5', 'the alias has moved on since');
  assert.equal(on(null, 'opus[1m]'), 'Opus 5.6');
  assert.equal(on('claude-haiku-4-5', null), 'Haiku 4.5', 'with or without its date');
  assert.equal(on('claude-opus-4-1', 'opus'), null, 'not one of these');
  assert.equal(on(null, null), null);
  assert.equal(currentModel(fallbackModels('claude'), 'claude-opus-4-1', null).id, 'opus', 'a list with no versions goes by family');
});

test('a Codex model is older once its family has a newer one', () => {
  const slugs = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.10-sol', 'my-model'];
  assert.deepEqual(codexOptions(slugs.map((slug) => ({ slug, efforts: [] }))).filter((m) => m.older).map((m) => m.id), ['gpt-6.2-astra', 'gpt-6.2-sol']);
});

test('a search finds a model by family, version or id, in any order', () => {
  const m = { id: 'claude-opus-5-5', label: 'Opus 5.5' };
  for (const q of ['opus', '5.5', '5 opus', 'OPUS 5.5', 'claude-opus']) assert.ok(matchesModel(m, q), q);
  assert.ok(!matchesModel(m, 'sonnet 5'));
});

test('a Claude row says its version even when the CLI only names the family', () => {
  const row = (id, resolved, name) => ({ id, resolved, name, line: '', efforts: [], older: false });
  const names = claudeOptions([
    row('opus', 'claude-opus-5-6', 'Opus'),
    row('opus[1m]', 'claude-opus-5-6', 'Opus (1M context)'),
    row('claude-opus-5', 'claude-opus-5', 'Opus 5'),
    row('best', 'gateway/custom', 'Best'),
    row('sonnet', null, 'Sonnet'),
  ]).map((m) => m.name);
  assert.deepEqual(names, ['Opus 5.6', 'Opus 5.6 1M', 'Opus 5', 'gateway/custom', 'Sonnet']);
});
