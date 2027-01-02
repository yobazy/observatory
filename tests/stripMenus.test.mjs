import test from 'node:test';
import assert from 'node:assert/strict';
import { stripParts } from '../src/nebula/composerStrip.ts';
import { continueChoices } from '../src/nebula/continuation.ts';
import { findQuestion } from '../src/nebula/question.ts';
import { claudeOptions, codexOptions, effortOn } from '../src/nebula/modelCatalog.ts';
import { afterSwitch, agentRows, changeIn, codexAnswer, confirmWords, continueWords, goAhead, listedRows, modeRows, modelMenu, moveHover, needsConfirm, settingFor, switchAnswered, switchCommand, switchPlan, waitingSwitch } from '../src/nebula/stripMenus.ts';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const claude = (id, resolved, name, older = false, efforts = EFFORTS) => ({ id, resolved, name, line: 'From the CLI', efforts, older });
const CLAUDE = claudeOptions([
  claude('opus', 'claude-opus-5-6', 'Opus 5.6'),
  claude('sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6'),
  claude('claude-opus-5-5', 'claude-opus-5-5', 'Opus 5.5', true),
  claude('claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001', 'Haiku 4.5', true, []),
]);

test("choosing a model or an effort on a Claude thread types Claude Code's own command", () => {
  assert.equal(switchCommand('claude', { what: 'model', value: 'sonnet' }), '/model sonnet');
  assert.equal(switchCommand('claude', { what: 'model', value: 'fable' }), '/model fable');
  assert.equal(switchCommand('claude', { what: 'model', value: 'claude-opus-5-5' }), '/model claude-opus-5-5', 'one version');
  assert.equal(switchCommand('claude', { what: 'effort', value: 'xhigh' }), '/effort xhigh');
});

test('nothing but a model id or a level is typed into a terminal', () => {
  assert.equal(switchCommand('claude', { what: 'model', value: 'sonnet\r/clear' }), null);
  assert.equal(switchCommand('claude', { what: 'model', value: 'opus and more' }), null);
  assert.equal(switchCommand('claude', { what: 'model', value: '--help' }), null);
  assert.equal(switchCommand('claude', { what: 'effort', value: 'ultra' }), null);
});

test('a CLI with no command checked here changes its launch setting instead', () => {
  assert.equal(switchCommand('open_code', { what: 'model', value: 'x' }), null);
  assert.deepEqual(settingFor('open_code', { what: 'model', value: 'x' }), { key: 'opencode_model', value: 'x' });
});

test('a Codex thread is switched on one line, keeping its effort, and nothing else is typed', () => {
  const typed = (c) => switchCommand('codex', c);
  assert.equal(typed({ what: 'effort', value: 'persistent' }), '/model --reasoning=persistent');
  assert.equal(typed({ what: 'model', value: 'gpt-6.2-sol' }), '/model gpt-6.2-sol');
  assert.equal(typed({ what: 'model', value: 'gpt-6.2-sol', effort: 'high' }), '/model gpt-6.2-sol --reasoning=high');
  assert.equal(typed({ what: 'effort', value: 'high\r/clear' }), null);
  assert.equal(typed({ what: 'model', value: 'gpt-6.2-sol', effort: 'high --speed=fast' }), null);
  assert.equal(typed({ what: 'model', value: '--reasoning=high' }), null);
  for (const c of [{ what: 'effort', value: 'low' }, { what: 'model', value: 'gpt-6.2-sol' }, { what: 'model', value: 'gpt-6-luna', effort: 'max' }]) assert.deepEqual(changeIn(typed(c)), c);
  assert.deepEqual(waitingSwitch([{ text: '/model gpt-6-luna --reasoning=max' }, { text: '/model --reasoning=low' }]), { model: 'gpt-6-luna', effort: 'low' });
});

test('Codex says whether it switched', () => {
  const sol = { what: 'model', value: 'gpt-6.2-sol', effort: 'high' };
  const high = '• Model changed to gpt-6.2-sol high for this session only';
  const box = ['', '› Ask Codex to do anything'];
  assert.equal(codexAnswer(box, sol), null);
  assert.equal(codexAnswer([high, ...box], sol).ok, true);
  assert.equal(codexAnswer([high, ...box], { what: 'model', value: 'gpt-6.2-sol' }).ok, true, 'at its own level');
  assert.equal(codexAnswer([high, ...box], { what: 'effort', value: 'high' }).ok, true);
  assert.equal(codexAnswer([high, ...box], { what: 'effort', value: 'xhigh' }), null, 'an earlier switch');
  assert.equal(codexAnswer([high, ...box], { what: 'model', value: 'gpt-6-luna' }), null);
  assert.equal(codexAnswer(['• Model changed to gpt-6.2-sol', '  high for this session only', ...box], sol).ok, true, 'wrapped');
  const no = ["■ Reasoning level 'persistent' is unavailable for", '  gpt-6-luna. Available: low, medium.'];
  assert.deepEqual(codexAnswer([high, ...no, ...box], sol), { ok: false, why: "Reasoning level 'persistent' is unavailable for gpt-6-luna. Available: low, medium." });
  assert.equal(codexAnswer(["■ Model 'x' is unavailable.", '▸ Ran ls', ...box], sol).why, "Model 'x' is unavailable.");
  assert.equal(codexAnswer([...no, high, ...box], sol).ok, true, 'an older refusal');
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

test('the model menu lists the CLI’s versions, ticks the one the log says it runs, and warns of the re-read', () => {
  const menu = modelMenu({ kind: 'claude', model: 'opus', effort: 'high', ran: 'claude-opus-5-5', offered: CLAUDE });
  assert.equal(menu.live, true);
  assert.deepEqual(
    menu.models.map((r) => [r.label, r.line, r.current, !!r.older]),
    [
      ['Opus 5.6', 'Complex and everyday work', false, false],
      ['Sonnet 5.6', 'Quicker and cheaper', false, false],
      ['Opus 5.5', '', true, true],
      ['Haiku 4.5', '', false, true],
    ],
    'started on "opus" when that was 5.5',
  );
  assert.deepEqual(menu.efforts.map((r) => [r.label, r.current]), [['Low', false], ['Medium', false], ['High', true], ['XHigh', false], ['Max', false]]);
  assert.equal(menu.efforts[4].line, 'The deepest and slowest. This session only.');
  assert.ok([...menu.models, ...menu.efforts].every((r) => r.note === null && r.key === ''), 'digits go to the search box');
  assert.deepEqual(menu.footer, [
    'A new model re-reads the thread.',
    'Picks set your default.',
  ]);
  assert.equal(menu.hint, 'A re-read uses more of your plan. Claude Code saves a pick as its default for new threads: to keep yours, start a new thread on this model instead.');
});

test('before the CLI has answered, the four families stand in and match by family', () => {
  const menu = modelMenu({ kind: 'claude', model: 'opus', effort: null, ran: 'claude-sonnet-5-5' });
  assert.deepEqual(menu.models.map((r) => [r.label, r.current]), [['Opus', false], ['Fable', false], ['Sonnet', true], ['Haiku', false]]);
  assert.equal(menu.efforts.length, 5);
});

test('a model with no effort levels says so in place of the steps', () => {
  const menu = modelMenu({ kind: 'claude', model: 'claude-haiku-4-5-20251001', effort: 'high', offered: CLAUDE });
  assert.deepEqual(menu.efforts, []);
  assert.equal(menu.noEffort, 'Haiku 4.5 has no effort levels.');
});

test('older models wait behind the fold, except the one in use; a search looks through them all', () => {
  const { models } = modelMenu({ kind: 'claude', model: 'claude-opus-5-5', effort: null, offered: CLAUDE });
  const labels = (rows) => rows.map((r) => r.label);
  const shut = listedRows(models, '', false);
  assert.deepEqual([labels(shut.rows), labels(shut.older), shut.more], [['Opus 5.6', 'Sonnet 5.6', 'Opus 5.5'], [], 1]);
  assert.deepEqual(labels(listedRows(models, '', true).older), ['Haiku 4.5']);
  assert.deepEqual(labels(listedRows(models, 'opus', false).rows), ['Opus 5.6', 'Opus 5.5']);
  assert.deepEqual(labels(listedRows(models, '4.5', false).rows), ['Haiku 4.5']);
  assert.deepEqual(listedRows(models, 'gpt', false).rows, []);
});

test('a Codex thread’s menu offers its models and its own model’s efforts; a CLI with neither has no menu', () => {
  const offered = codexOptions([
    { slug: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', line: 'Most capable.', efforts: ['low', 'max', 'ultra'], defaultEffort: 'low' },
    { slug: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'medium'] },
  ]);
  const menu = modelMenu({ kind: 'codex', model: 'gpt-6-luna', effort: 'low', ran: null, offered });
  assert.equal(menu.live, true);
  assert.deepEqual(menu.models.map((r) => [r.id, r.label, r.line, r.current]), [
    ['gpt-6.3-astra', 'GPT-6.3-Astra', 'Most capable', false],
    ['gpt-6-luna', 'GPT-6-Luna', '', true],
  ]);
  assert.deepEqual(menu.efforts.map((r) => [r.id, r.current]), [['low', true], ['medium', false]]);
  assert.deepEqual(menu.footer, ['A new model re-reads the thread.', 'Picks change this thread only.']);
  assert.equal(menu.hint, null);
  const astra = modelMenu({ kind: 'codex', model: 'gpt-6.3-astra', effort: 'low', offered });
  assert.equal(astra.efforts[0].line, 'Its default. Quick, with little thinking.');
  assert.deepEqual(modelMenu({ kind: 'codex', model: null, effort: null, offered }).efforts.map((r) => r.label), ['Low', 'Max', 'Ultra'], 'its first model’s, on the default');
  assert.deepEqual(modelMenu({ kind: 'codex', model: null, effort: null }).models, [], 'none known: only the scale');
  assert.equal(modelMenu({ kind: 'muse', model: null, effort: null }), null);
  assert.equal(modelMenu({ kind: 'grok', model: 'grok-4', effort: null }), null, 'no setting of its own in nebula');
});

test('a switch waiting in the queue is what the thread will be on', () => {
  assert.deepEqual(changeIn('/model claude-opus-5-5'), { what: 'model', value: 'claude-opus-5-5' });
  assert.equal(changeIn('/model opus and then fix it'), null);
  assert.equal(changeIn('/effort loads'), null);
  assert.deepEqual(waitingSwitch([{ text: '/model opus' }, { text: 'run the tests' }, { text: '/model sonnet' }, { text: '/effort max' }]), { model: 'sonnet', effort: 'max' });
  assert.deepEqual(waitingSwitch([{ text: 'hello' }]), {});
});

test('Claude Code’s own “Switch model?” is answered yes, and nothing else is', () => {
  const asked = [
    '  Switch model?',
    '  Your next response will be slower and use more tokens',
    '  This conversation is cached for the current model. Switching to Opus 5 means the full history gets re-read.',
    '',
    '  ❯ 1. Yes, switch to Opus 5',
    '    2. No, go back',
    '',
    '  enter to confirm · esc to cancel',
  ];
  assert.equal(goAhead(asked, findQuestion(asked))?.key, '1');
  const other = ['  Do you want to run rm -rf build?', '', '  ❯ 1. Yes', '    2. No', '', '  esc to cancel'];
  assert.equal(goAhead(other, findQuestion(other)), null);
  assert.equal(goAhead(asked, null), null);
});

test('a switch is answered by the line under it, not by an earlier switch’s', () => {
  const earlier = ['❯ /model opus', '  ⎿  Set model to Opus 5.6 and saved as your default for new sessions', ''];
  assert.equal(switchAnswered([...earlier, '❯ /model claude-opus-5-5'], '/model claude-opus-5-5'), false);
  assert.equal(switchAnswered([...earlier, '❯ /model claude-opus-5-5', '  ⎿  Set model to Opus 5.5 and saved as your default'], '/model claude-opus-5-5'), true);
  assert.equal(switchAnswered(earlier, '/model claude-opus-5-5'), false);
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

test('the strip says the effort the log shows, and what a model’s own default is', () => {
  const offered = codexOptions([{ slug: 'gpt-6.3-astra', efforts: ['low', 'high'], defaultEffort: 'low' }, { slug: 'gpt-6-luna', efforts: ['low'] }]);
  const was = { model: null, effort: null, ran: 'gpt-6.3-astra', ranAt: 1_000, ranEffort: 'default' };
  const on = (i, s) => effortOn(offered, afterSwitch(i, s));
  assert.equal(on(was), 'low', 'nothing asked for one');
  assert.equal(on({ ...was, ran: 'gpt-6-luna' }), null, 'not said by this Codex');
  assert.equal(on({ ...was, ranEffort: undefined }), null, 'not said by an older Observatory');
  assert.equal(on({ ...was, effort: 'high', ranEffort: undefined }), 'high');
  assert.equal(on({ ...was, effort: 'low', ranEffort: 'high' }), 'high', 'changed in its terminal');
  assert.equal(on(was, { effort: 'high', at: 2_000 }), 'high');
  assert.equal(on({ ...was, ranAt: 3_000, ranEffort: 'low' }, { effort: 'high', at: 2_000 }), 'low', 'a request since');
  assert.equal(on(was, { model: 'gpt-6.3-astra', effort: 'default', at: 2_000 }), 'low');
});

test('the agents a thread can continue in are rows without a digit, and one at its limit can’t be picked', () => {
  const rows = agentRows(continueChoices('claude', ['claude', 'codex', 'cursor'], ['claude', 'cursor']));
  assert.deepEqual(
    rows.map((r) => [r.id, r.key, r.label, r.line, r.current, !!r.off]),
    [
      ['codex', '', 'Codex', '', false, false],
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

test('going back changes only switches made since the last queued message', () => {
  const queued = (...texts) => texts.map((text, i) => ({ id: String(i), text }));
  const low = { what: 'effort', value: 'low' };
  const opus = { what: 'model', value: 'opus' };
  assert.deepEqual(switchPlan(queued('/effort high'), low, true), { replace: ['0'], stays: true });
  assert.deepEqual(switchPlan(queued('/effort high', 'first', '/effort max'), low, true), { replace: ['2'], stays: false });
  assert.deepEqual(switchPlan(queued('/model sonnet', 'first', '/model haiku'), opus, true), { replace: ['2'], stays: false });
  assert.deepEqual(switchPlan(queued('/model opus', 'first', '/model haiku'), opus, false), { replace: ['2'], stays: true });
  assert.deepEqual(switchPlan([{ id: 'now', text: '/model sonnet', sending: true }], opus, true), { replace: [], stays: false });
});
