import test from 'node:test';
import assert from 'node:assert/strict';
import { codexOptions } from '../src/nebula/modelCatalog.ts';
import { effortChoices, isPicked, launchFor, menuBelow, pickModel, startMenu, startWords } from '../src/nebula/startModel.ts';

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
    [...menu.models, ...menu.efforts].filter((r) => r.current).map((r) => r.label),
    ['Opus', 'High'],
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

test('the effort on its own lists the model’s levels, with what it starts on when none is picked marked', () => {
  const levels = ['low', 'high', 'max'];
  assert.deepEqual(effortChoices(levels, null, null), {
    value: '',
    choices: [
      { value: '', label: 'Default effort' },
      { value: 'low', label: 'Low effort' },
      { value: 'high', label: 'High effort' },
      { value: 'max', label: 'Max effort' },
    ],
  });
  const own = effortChoices(levels, 'high', 'max');
  assert.equal(own.value, 'max');
  assert.deepEqual(own.choices.map((c) => c.label), ['Low effort', 'High effort (default)', 'Max effort']);
  // Settings' own level picked is the same as none.
  assert.equal(effortChoices(levels, 'high', 'high').value, '');
  // A model without Settings' level doesn't offer going back to it.
  assert.deepEqual(effortChoices(['low', 'high'], 'max', 'high').choices.map((c) => c.value), ['low', 'high']);
  assert.equal(effortChoices([], 'high', null), null);
});

test('an alias is said as the version it runs once the CLI has said which', () => {
  const offered = [{ id: 'opus', resolved: 'claude-opus-5-6', name: 'Opus 5.6', line: '', efforts: [], older: false }];
  assert.equal(startWords({ model: 'opus', effort: 'max' }, offered), 'Opus 5.6 · max');
  assert.equal(startWords({ model: 'claude-opus-5-5', effort: null }, offered), 'Opus 5.5');
});

test('picking a model keeps the effort, or takes the nearest one under it the model has', () => {
  const [astra, luna] = codexOptions([
    { slug: 'gpt-6.3-astra', efforts: ['low', 'high', 'max', 'ultra'] },
    { slug: 'gpt-6-luna', efforts: ['low', 'high', 'max'] },
  ]);
  const at = (effort) => ({ model: 'gpt-6.3-astra', effort });
  assert.deepEqual(pickModel(astra, at('ultra'), { effort: 'ultra' }), { model: 'gpt-6.3-astra', effort: 'ultra' });
  assert.deepEqual(pickModel(luna, at('ultra'), { effort: 'ultra' }), { model: 'gpt-6-luna', effort: 'max' });
  assert.deepEqual(pickModel(luna, at('minimal'), {}), { model: 'gpt-6-luna', effort: 'low' }, 'from Settings, and under them all');
  assert.deepEqual(pickModel(luna, at(null), {}), { model: 'gpt-6-luna' });
});

test('the menu opens where it has room: upward from the pet’s box at the bottom of the window', () => {
  assert.equal(menuBelow({ top: 775, bottom: 799 }, 900), false);
  assert.equal(menuBelow({ top: 400, bottom: 424 }, 900), true);
  // A short window: whichever side has more.
  assert.equal(menuBelow({ top: 100, bottom: 124 }, 400), true);
  assert.equal(menuBelow({ top: 250, bottom: 274 }, 400), false);
});
