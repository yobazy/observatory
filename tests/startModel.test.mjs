import test from 'node:test';
import assert from 'node:assert/strict';
import { isPicked, launchFor, startMenu, startWords } from '../src/nebula/startModel.ts';

const settings = { claude_model: 'claude-opus-5-5', claude_effort: 'high', codex_effort: 'default' };

test('a thread starts on the model and effort picked for it, else its preset’s, else Settings’ for its kind', () => {
  assert.deepEqual(launchFor('claude', settings, undefined, { model: 'sonnet', effort: 'low' }), { model: 'sonnet', effort: 'low' });
  assert.deepEqual(launchFor('claude', settings, undefined, {}), { model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual(launchFor('claude', settings), { model: 'claude-opus-5-5', effort: 'high' });
  // One picked keeps the other from Settings.
  assert.deepEqual(launchFor('claude', settings, null, { effort: 'max' }), { model: 'claude-opus-5-5', effort: 'max' });
  // A preset's own over Settings', a pick over the preset's.
  const preset = { model: 'haiku', effort: null };
  assert.deepEqual(launchFor('claude', settings, preset), { model: 'haiku', effort: 'high' });
  assert.deepEqual(launchFor('claude', settings, preset, { model: 'fable' }), { model: 'fable', effort: 'high' });
  // Settings' "default" is the CLI's own.
  assert.deepEqual(launchFor('codex', settings), { model: null, effort: null });
  assert.equal(isPicked({}), false);
  assert.equal(isPicked({ model: undefined, effort: 'low' }), true);
});

test('the choice next to Start says what it starts on, as the strip says it', () => {
  assert.equal(startWords({ model: 'claude-opus-5-5', effort: 'high' }), 'Opus 5.5 · high');
  assert.equal(startWords({ model: 'sonnet', effort: null }), 'Sonnet');
  assert.equal(startWords({ model: null, effort: 'low' }), 'Default model · low');
  assert.equal(startWords({ model: null, effort: null }), 'Default model');
});

test('its menu ticks what it would start on, has no running-thread notes, and says it’s for this thread only', () => {
  const menu = startMenu('claude', { model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual(
    [...menu.models, ...menu.efforts].map((r) => [r.key, r.label, r.current]),
    [
      ['1', 'Opus', true],
      ['2', 'Fable', false],
      ['3', 'Sonnet', false],
      ['4', 'Haiku', false],
      ['5', 'Low', false],
      ['6', 'Medium', false],
      ['7', 'High', true],
      ['8', 'XHigh', false],
      ['9', 'Max', false],
    ],
  );
  assert.equal(menu.sub, 'For this thread only. New threads still start on Settings › Agents.');
  const codex = startMenu('codex', { model: null, effort: 'low' });
  assert.deepEqual(codex.models, []);
  assert.deepEqual(
    codex.efforts.map((r) => [r.id, r.current, r.note]),
    [
      ['minimal', false, null],
      ['low', true, null],
      ['medium', false, null],
      ['high', false, null],
      ['xhigh', false, null],
    ],
  );
  assert.equal(startMenu('muse', { model: null, effort: null }), null);
});
