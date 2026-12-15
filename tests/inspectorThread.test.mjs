import test from 'node:test';
import assert from 'node:assert/strict';
import { detailRows, mcpRows, modelWord, threadPlan } from '../src/nebula/inspectorThread.ts';
import { keepMeter } from '../src/nebula/contextGauge.ts';
import { readInspector } from '../src/nebula/inspector.ts';

const NOW = 1_797_156_000_000;
const AT = NOW / 1000;

const todoWrite = (todos) => ({ tool: 'TodoWrite', target: '', ok: true, input: { todos } });
const you = (n, text, at = AT - 3600) => ({ n, kind: 'you', text, at, steps: [] });
const steps = (n, list, at = AT - 3000) => ({ n, kind: 'steps', text: '', at, steps: list });
const said = (n, text, at = AT - 2900) => ({ n, kind: 'claude', text, at, steps: [] });

const PLAN = [
  { content: 'Find where slugs are made', status: 'completed', activeForm: 'Finding where slugs are made' },
  { content: 'Spell out letters', status: 'in_progress', activeForm: 'Spelling out letters' },
  { content: 'Run the tests', status: 'pending' },
];

test('the Plan tab shows the latest todo list of the turn under way', () => {
  const entries = [you(0, 'fix slugs'), steps(1, [todoWrite(PLAN), { tool: 'Read', target: 'slug.ts', ok: true }]), said(2, 'On it.')];
  assert.deepEqual(threadPlan(entries), {
    list: [
      { content: 'Find where slugs are made', status: 'completed', activeForm: 'Finding where slugs are made' },
      { content: 'Spell out letters', status: 'in_progress', activeForm: 'Spelling out letters' },
      { content: 'Run the tests', status: 'pending' },
    ],
    at: AT - 3000,
    current: true,
  });
});

test('a todo list from before your last message is still the plan, marked as from an earlier turn', () => {
  const done = PLAN.map((t) => ({ ...t, status: 'completed' }));
  const entries = [you(0, 'fix slugs'), steps(1, [todoWrite(PLAN)]), steps(2, [todoWrite(done)], AT - 2000), said(3, 'Done.'), you(4, 'thanks', AT - 60)];
  const plan = threadPlan(entries);
  assert.equal(plan.current, false);
  assert.equal(plan.at, AT - 2000);
  assert.deepEqual(plan.list.map((t) => t.status), ['completed', 'completed', 'completed']);
});

test('a thread that never kept a todo list has no plan', () => {
  assert.equal(threadPlan([you(0, 'hi'), said(1, 'Hello.')]), null);
  assert.equal(threadPlan([]), null);
});

test('MCP servers read trouble first, then by name, with their tool count', () => {
  const mcp = {
    at: NOW - 60_000,
    servers: [
      { name: 'github', state: 'connected', tools: 12 },
      { name: 'claude.ai Gmail', state: 'connected', tools: 1 },
      { name: 'claude-in-chrome', state: 'connected', tools: 0 },
      { name: 'claude.ai Notion', state: 'connecting', tools: 0 },
      { name: 'sentry', state: 'failed', tools: 0 },
      { name: 'claude.ai Linear', state: 'needs-auth', tools: 0 },
      { name: 'odd', state: 'something-new', tools: 0 },
    ],
  };
  assert.deepEqual(mcpRows(mcp), [
    { name: 'sentry', state: 'failed', line: 'Failed' },
    { name: 'claude.ai Linear', state: 'needs-auth', line: 'Needs sign-in' },
    { name: 'claude.ai Notion', state: 'connecting', line: 'Connecting' },
    { name: 'odd', state: 'connecting', line: 'Connecting' },
    { name: 'claude-in-chrome', state: 'connected', line: 'Connected' },
    { name: 'claude.ai Gmail', state: 'connected', line: 'Connected · 1 tool' },
    { name: 'github', state: 'connected', line: 'Connected · 12 tools' },
  ]);
});

test('a log that reported no MCP servers has none to show', () => {
  assert.equal(mcpRows(undefined), null);
  assert.equal(mcpRows({ at: NOW, servers: [] }), null);
});

test('Details says the model the log reports, the effort, permissions, when it started and its turns', () => {
  const read = {
    entries: [you(0, 'fix slugs', AT - 3 * 3600), said(1, 'On it.'), you(2, 'and the tests'), said(3, 'Done.')],
    dropped: 0,
    context: { tokens: 1, model: 'claude-opus-5-5', at: NOW },
  };
  assert.deepEqual(detailRows({ model: 'opus', effort: 'high' }, read, 'Run free', NOW), [
    { label: 'Model', value: 'Opus 5.5' },
    { label: 'Effort', value: 'high' },
    { label: 'Permissions', value: 'Run free' },
    { label: 'Started', value: '3 h ago' },
    { label: 'Turns', value: '2' },
  ]);
});

test('Details falls back to what the thread was started with, and a long thread says its start was dropped', () => {
  const read = { entries: [you(600, 'more', AT - 2 * 86400), said(601, 'Ok.')], dropped: 600 };
  assert.deepEqual(detailRows({ model: null, effort: 'default' }, read, null, NOW), [
    { label: 'Model', value: "The CLI's default" },
    { label: 'Effort', value: "The CLI's default" },
    { label: 'Started', value: '2 days ago or earlier' },
    { label: 'Turns', value: '1+' },
  ]);
  assert.deepEqual(detailRows({ model: 'gpt-5.5', effort: null }, null, null, NOW), [
    { label: 'Model', value: 'gpt-5.5' },
    { label: 'Effort', value: "The CLI's default" },
  ]);
});

test('model ids read as their names', () => {
  assert.equal(modelWord('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelWord('claude-opus-4-5-20251101'), 'Opus 4.5');
  assert.equal(modelWord('claude-sonnet-4-5[1m]'), 'Sonnet 4.5 (1M)');
  assert.equal(modelWord('claude-haiku-4'), 'Haiku 4');
  assert.equal(modelWord('opus'), 'Opus');
  assert.equal(modelWord('gpt-5.5'), 'gpt-5.5');
});

test('a read carries its MCP servers, kept as the same object while they say the same', () => {
  const mcp = { at: 1, servers: [{ name: 'github', state: 'connected', tools: 3 }] };
  assert.equal(keepMeter(null, { mcp }).mcp, mcp);
  const again = keepMeter({ mcp }, { mcp: { at: 1, servers: [{ name: 'github', state: 'connected', tools: 3 }] } });
  assert.equal(again.mcp, mcp);
  const failed = { at: 2, servers: [{ name: 'github', state: 'failed', tools: 0 }] };
  assert.equal(keepMeter({ mcp }, { mcp: failed }).mcp, failed);
});

test('a window left on Plan or Details comes back on it', () => {
  const saved = (tab) => ({ getItem: () => JSON.stringify({ open: true, width: 320, tab }) });
  assert.equal(readInspector(saved('plan'), 'main').tab, 'plan');
  assert.equal(readInspector(saved('details'), 'main').tab, 'details');
});
