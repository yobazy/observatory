import test from 'node:test';
import assert from 'node:assert/strict';
import { stripParts } from '../src/nebula/composerStrip.ts';
import { continueChoices } from '../src/nebula/continuation.ts';
import { afterSwitch, agentRows, confirmWords, continueWords, modeRows, modelMenu, moveHover, needsConfirm, settingFor, switchCommand } from '../src/nebula/stripMenus.ts';

test("choosing a model or an effort on a Claude thread types Claude Code's own command", () => {
  assert.equal(switchCommand('claude', { what: 'model', value: 'sonnet' }), '/model sonnet');
  assert.equal(switchCommand('claude', { what: 'model', value: 'fable' }), '/model fable');
  assert.equal(switchCommand('claude', { what: 'effort', value: 'xhigh' }), '/effort xhigh');
});

test('nothing but the menu’s own choices is typed into a terminal', () => {
  assert.equal(switchCommand('claude', { what: 'model', value: 'sonnet\r/clear' }), null);
  assert.equal(switchCommand('claude', { what: 'model', value: 'claude-opus-5-5' }), null, 'only the aliases the menu offers');
  assert.equal(switchCommand('claude', { what: 'effort', value: 'ultra' }), null);
});

test('a CLI with no command checked here changes its launch setting instead', () => {
  assert.equal(switchCommand('codex', { what: 'effort', value: 'high' }), null);
  assert.deepEqual(settingFor('codex', { what: 'effort', value: 'high' }), { key: 'codex_effort', value: 'high' });
  assert.deepEqual(settingFor('open_code', { what: 'model', value: 'x' }), { key: 'opencode_model', value: 'x' });
});

test('each mode has its line and number key, and Run free says it waits for new threads', () => {
  const rows = modeRows('claude', 'ask');
  assert.deepEqual(
    rows.map((r) => [r.key, r.label, r.line, r.current, r.note]),
    [
      ['1', 'Ask me', 'Claude asks before commands and edits.', true, null],
      ['2', 'Reviewer approves', 'A reviewer model answers what Claude would ask you, and passes you the rest.', false, null],
      ['3', 'Run free', 'Threads never ask, anywhere on the machine, and nothing is refused.', false, 'Applies to new threads in this project'],
    ],
  );
  assert.equal(rows[2].free, true);
  assert.equal(modeRows('claude', 'free')[2].note, null, 'the one it already runs on says nothing');
  assert.deepEqual(
    modeRows('codex', 'ask').map((r) => r.note),
    [null, 'Applies to Claude threads in this project', 'Applies to Claude threads in this project'],
  );
});

test('the model menu numbers its models, then its efforts, each with a short line, and warns of the re-read', () => {
  const menu = modelMenu({ kind: 'claude', model: 'opus', effort: 'high', ran: 'claude-sonnet-5-5' });
  assert.equal(menu.live, true);
  assert.deepEqual(
    menu.models.map((r) => [r.key, r.label, r.current]),
    [['1', 'Opus', false], ['2', 'Fable', false], ['3', 'Sonnet', true], ['4', 'Haiku', false]],
    'the log says what it runs on now',
  );
  assert.deepEqual(
    menu.efforts.map((r) => [r.key, r.id, r.current]),
    [['5', 'low', false], ['6', 'medium', false], ['7', 'high', true], ['8', 'xhigh', false], ['9', 'max', false]],
  );
  assert.equal(menu.models[0].line, 'Complex and everyday work');
  assert.deepEqual(menu.efforts.map((r) => r.label), ['Low', 'Medium', 'High', 'XHigh', 'Max']);
  assert.equal(menu.efforts[4].line, 'The deepest and slowest. This session only.');
  assert.ok([...menu.models, ...menu.efforts].every((r) => r.note === null));
  assert.deepEqual(menu.footer, [
    'Switching model re-reads the whole thread.',
    'Claude Code keeps your pick as its new default.',
  ]);
  assert.equal(menu.hint, 'A re-read uses more of your plan. To keep your default, start a new thread on this model instead.');
});

test('a Codex thread’s menu offers its efforts for new threads; a CLI with neither has no menu', () => {
  const menu = modelMenu({ kind: 'codex', model: 'gpt-6-astra', effort: 'low', ran: null });
  assert.equal(menu.live, false);
  assert.deepEqual(menu.models, []);
  assert.deepEqual(
    menu.efforts.map((r) => [r.key, r.id, r.current, r.note]),
    [
      ['1', 'minimal', false, 'Applies to new Codex threads'],
      ['2', 'low', true, 'Applies to new Codex threads'],
      ['3', 'medium', false, 'Applies to new Codex threads'],
      ['4', 'high', false, 'Applies to new Codex threads'],
      ['5', 'xhigh', false, 'Applies to new Codex threads'],
    ],
  );
  assert.deepEqual(menu.footer, ['Applies to new Codex threads'], 'said once under the scale too');
  assert.equal(modelMenu({ kind: 'muse', model: null, effort: null }), null);
  assert.equal(modelMenu({ kind: 'grok', model: 'grok-4', effort: null }), null, 'no setting of its own in nebula');
});

test('the arrows step through the models, treat the effort scale as one stop, and run along it', () => {
  // Four models (0–3), then five efforts (4–8) with the third ticked.
  const menu = [{ rows: 4 }, { rows: 5, scale: true, current: 2 }];
  assert.equal(moveHover(menu, 0, 'ArrowDown'), 1);
  assert.equal(moveHover(menu, 3, 'ArrowDown'), 6, 'into the scale at its ticked level');
  assert.equal(moveHover(menu, 7, 'ArrowDown'), 0, 'and out of it to the top, wherever it stood');
  assert.equal(moveHover(menu, 7, 'ArrowUp'), 3, 'or back to the last model');
  assert.equal(moveHover(menu, 0, 'ArrowUp'), 6);
  assert.equal(moveHover(menu, 6, 'ArrowRight'), 7);
  assert.equal(moveHover(menu, 8, 'ArrowRight'), 8, 'it stops at the ends');
  assert.equal(moveHover(menu, 4, 'ArrowLeft'), 4);
  assert.equal(moveHover(menu, 2, 'ArrowRight'), 2, 'the models have no sideways');
  // Codex: only the scale.
  assert.equal(moveHover([{ rows: 5, scale: true, current: 1 }], 3, 'ArrowDown'), 3);
  assert.equal(moveHover([{ rows: 5, scale: true, current: 1 }], 3, 'ArrowLeft'), 2);
  // The mode menu: plain rows that wrap.
  assert.equal(moveHover([{ rows: 3 }], 2, 'ArrowDown'), 0);
  assert.equal(moveHover([{ rows: 3 }], 0, 'ArrowUp'), 2);
});

test('a model switch asks first only when more than half the context is used', () => {
  const model = { what: 'model', value: 'sonnet' };
  assert.equal(needsConfirm(model, true, 51), true);
  assert.equal(needsConfirm(model, true, 50), false);
  assert.equal(needsConfirm(model, true, null), false, 'before its first request');
  assert.equal(needsConfirm({ what: 'effort', value: 'low' }, true, 90), false);
  assert.equal(needsConfirm(model, false, 90), false, 'a setting for new threads re-reads nothing');
  assert.deepEqual(confirmWords('storefront', 'Sonnet', 62), {
    title: 'Switch storefront to Sonnet?',
    body: 'Its context is 62% full. Switching re-reads all of it, which uses more of your plan.',
  });
});

test('the strip says the switched model and effort until the log shows a request since', () => {
  const was = { model: 'opus[1m]', effort: 'high', ran: 'claude-opus-5-5', ranAt: 1_000 };
  const words = (i) => stripParts({ level: 'ask', ...i, gauge: null }).model;
  assert.equal(words(afterSwitch(was, undefined)), 'Opus 5.5 1M · high');
  const switched = { model: 'sonnet', effort: 'low', at: 2_000 };
  assert.equal(words(afterSwitch(was, switched)), 'Sonnet · low', 'the older request ran on Opus');
  assert.equal(
    words(afterSwitch({ ...was, ran: 'claude-sonnet-5-5', ranAt: 3_000 }, switched)),
    'Sonnet 5.5 · low',
    'no 1M carried over from the model it started on',
  );
  assert.equal(words(afterSwitch(was, { effort: 'max', at: 2_000 })), 'Opus 5.5 1M · max');
});

test('the agents a thread can continue in are rows without a digit, and one at its limit can’t be picked', () => {
  const rows = agentRows(continueChoices('claude', ['claude', 'codex', 'cursor'], ['claude', 'cursor']));
  assert.deepEqual(
    rows.map((r) => [r.id, r.key, r.label, r.line, r.current, !!r.off]),
    [
      ['codex', '', 'Codex', 'New thread, same checkout', false, false],
      ['cursor', '', 'Cursor', 'At its usage limit too', false, true],
    ],
  );
  assert.deepEqual(agentRows([]), []);
});

test('continuing in another agent asks first, and warns when the thread still shows as working', () => {
  const idle = continueWords('Cart Sync', 'codex', false);
  assert.equal(idle.title, 'Continue Cart Sync in Codex?');
  assert.equal(idle.yes, 'Continue');
  assert.doesNotMatch(idle.body, /working/);
  assert.match(continueWords('Cart Sync', 'codex', true).body, /still shows as working, so stop it first/);
});
