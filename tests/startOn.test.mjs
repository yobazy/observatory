import test from 'node:test';
import assert from 'node:assert/strict';
import { onWords, startOn } from '../src/nebula/startOn.ts';

const MODELS = {
  claude: [
    { id: 'opus', resolved: 'claude-opus-5-6', name: 'Opus 5.6', line: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], older: false },
    { id: 'sonnet', resolved: 'claude-sonnet-5-6', name: 'Sonnet 5.6', line: '', efforts: ['low', 'medium', 'high'], older: false },
  ],
  codex: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', line: '', efforts: ['low', 'medium', 'high'], older: false }],
};
const models = (k) => MODELS[k] ?? [];
const settings = { claude_model: 'opus', claude_effort: 'high' };
const on = (o) => startOn({ hand: {}, said: null, kinds: ['claude', 'codex'], usual: undefined, settings, models, ...o });

test('nothing asked for is Settings, sent as nothing picked', () => {
  const got = on({});
  assert.deepEqual(got, { kind: 'claude', picked: {}, launch: { model: 'opus', effort: 'high' }, missing: null });
  assert.equal(onWords(got, models('claude')), 'Opus 5.6 · High');
  assert.equal(on({ usual: 'codex' }).kind, 'codex');
});

test('what the words ask for is what it starts on, and says so', () => {
  const got = on({ usual: 'codex', said: { kind: 'claude', model: 'sonnet', effort: 'low' } });
  assert.deepEqual([got.kind, got.picked], ['claude', { model: 'sonnet', effort: 'low' }]);
  assert.equal(onWords(got, models('claude')), 'Sonnet 5.6 · Low');
  assert.deepEqual(on({ said: { effort: 'max' } }).picked, { effort: 'max' });
});

test('a pick by hand wins over the words, and is only its own agent\'s', () => {
  const said = { kind: 'claude', model: 'sonnet', effort: 'low' };
  assert.deepEqual(on({ said, hand: { model: { kind: 'claude', model: 'opus' } } }).picked, { model: 'opus', effort: 'low' });
  // Cleared by hand: Settings' own, though the words still say it.
  assert.deepEqual(on({ said, hand: { model: { kind: 'claude', own: true } } }).picked, {});
  const other = on({ said, hand: { kind: 'codex', model: { kind: 'claude', model: 'opus' } } });
  assert.deepEqual([other.kind, other.picked], ['codex', {}]);
});

test('choosing the default effort keeps the requested model even when the CLI supplies the default', () => {
  const said = { kind: 'claude', model: 'sonnet', effort: 'low' };
  const hand = { model: { kind: 'claude', effort: null } };
  assert.deepEqual(on({ said, hand }).picked, { model: 'sonnet', effort: 'high' });
  assert.deepEqual(on({ said, hand, settings: {} }).launch, { model: 'sonnet', effort: null });
});

test('a level the model lacks is the nearest under it', () => {
  assert.deepEqual(on({ said: { kind: 'claude', model: 'sonnet', effort: 'max' } }).picked, { model: 'sonnet', effort: 'high' });
});

test('an agent that is not on there is said, and its model not given to another', () => {
  const got = on({ kinds: ['claude'], said: { kind: 'codex', model: 'gpt-6.3-astra', effort: 'low' } });
  assert.deepEqual([got.kind, got.missing, got.picked], ['claude', 'codex', {}]);
  // Until its machine has said, what was asked for stands.
  assert.deepEqual([on({ kinds: null }).kind, on({ kinds: null, said: { kind: 'codex' } }).kind], [null, 'codex']);
});
