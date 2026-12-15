import test from 'node:test';
import assert from 'node:assert/strict';
import { stripParts } from '../src/nebula/composerStrip.ts';
import { afterSwitch, confirmWords, modeRows, modelMenu, needsConfirm, settingFor, switchCommand } from '../src/nebula/stripMenus.ts';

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
      ['3', 'Run free', 'Threads never ask, anywhere on the machine, except for fixed limits such as sudo and your keys.', false, 'Applies to new threads in this project'],
    ],
  );
  assert.equal(rows[2].free, true);
  assert.equal(modeRows('claude', 'free')[2].note, null, 'the one it already runs on says nothing');
  assert.deepEqual(
    modeRows('codex', 'ask').map((r) => r.note),
    [null, 'Applies to Claude threads in this project', 'Applies to Claude threads in this project'],
  );
});

test('the model menu numbers its models, then its efforts, each with a line, and warns of the re-read', () => {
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
  assert.equal(menu.models[0].line, 'For complex work and everyday tasks.');
  assert.equal(menu.efforts[4].line, 'The deepest and slowest. Claude Code keeps it for this session only.');
  assert.ok([...menu.models, ...menu.efforts].every((r) => r.note === null));
  assert.deepEqual(menu.footer, [
    'Switching re-reads the whole thread, which uses more of your plan.',
    'Claude Code also keeps it as its default for new sessions.',
    'To keep your default, start a new thread on this model instead.',
  ]);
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
  assert.deepEqual(menu.footer, []);
  assert.equal(modelMenu({ kind: 'muse', model: null, effort: null }), null);
  assert.equal(modelMenu({ kind: 'grok', model: 'grok-4', effort: null }), null, 'no setting of its own in nebula');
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
