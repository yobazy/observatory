import test from 'node:test';
import assert from 'node:assert/strict';
import { costOf, mergeReports, summarize, totalTokens } from '../src/nebula/usageData.ts';

const now = new Date(2026, 8, 29, 12).getTime() / 1000;
const state = {
  agents: {
    a: { id: 'a', kind: 'claude', session_id: 'same-id', worktree_id: 'w', name: 'Claude task' },
    b: { id: 'b', kind: 'codex', session_id: 'same-id', worktree_id: 'w', name: 'Codex task' },
  },
  projects: { p: { id: 'p', name: 'Project', repo_path: '/repo' } },
  worktrees: { w: { id: 'w', project_id: 'p', path: '/repo', is_main: true } },
};
const bucket = (overrides = {}) => ({
  source: 'claude', session: 'same-id', cwd: '/repo', model: 'claude-opus-5-5',
  hour: now, input: 100, output: 20, cacheRead: 40, cacheWrite5m: 10, cacheWrite1h: 0,
  responses: 1, ...overrides,
});
const report = (...buckets) => ({ sources: [], files: 1, buckets });

test('all agent totals retain tokens even when a price is unknown', () => {
  const known = bucket();
  const unknown = bucket({ source: 'codex', model: 'unpriced-model' });
  const sum = summarize(report(known, unknown), state, { days: 7, now });
  assert.equal(sum.range.tokens, 340);
  assert.equal(sum.range.unpricedTokens, 170);
  assert.equal(sum.range.cost, costOf(known, known.model));
  assert.deepEqual(sum.tasks.map((t) => t.label).sort(), ['Claude task', 'Codex task']);
  assert.equal(sum.projects.length, 1);
  assert.equal(sum.projects[0].tokens, 340);
});

test('agent filter applies to totals, tasks, projects and daily chart', () => {
  const sum = summarize(report(bucket(), bucket({ source: 'codex', model: 'gpt-6-astra' })), state, { days: 7, source: 'codex', now });
  assert.equal(sum.tasks.length, 1);
  assert.equal(sum.tasks[0].agent.id, 'b');
  assert.equal(sum.range.tokens, 170);
  assert.equal(sum.today.tokens, 170);
  assert.equal(sum.daily.at(-1).tokens, 170);
  assert.equal(sum.block.tokens, 170);
});

test('recorded costs take precedence, including genuinely free requests', () => {
  assert.equal(costOf(bucket({ recordedCost: 0 }), 'unknown'), 0);
  assert.equal(costOf(bucket({ recordedCost: 1.23 }), 'gpt-6-astra'), 1.23);
  assert.equal(costOf(bucket(), 'unknown'), null);
  assert.equal(costOf(bucket({ recordedCost: -1 }), 'unknown'), null);
});

test('pricing accepts dated snapshots without guessing rates for other variants', () => {
  const tokens = bucket();
  assert.equal(costOf(tokens, 'claude-opus-5-5-20260901'), costOf(tokens, 'claude-opus-5-5'));
  assert.equal(costOf(tokens, 'gpt-6-astra-2026-09-03'), costOf(tokens, 'gpt-6-astra'));
  assert.equal(costOf(tokens, 'gpt-6-astra-pro'), null);
  assert.equal(costOf(tokens, 'claude-future-model'), null);
  assert.equal(totalTokens(tokens), 170);
});

test('a project filter narrows the chart and totals, not the project list or the 5-hour window; future and old usage stay out of totals', () => {
  const data = report(bucket(), bucket({ cwd: '/outside', session: 'outside' }), bucket({ hour: now + 3600 }), bucket({ hour: now - 40 * 86400 }));
  const sum = summarize(data, state, { days: 7, project: 'p', now });
  assert.equal(sum.range.tokens, 170);
  assert.equal(sum.projects.length, 2);
  assert.equal(sum.daily.at(-1).tokens, 170);
  assert.equal(summarize(data, state, { days: 7, now }).daily.at(-1).tokens, 340);
  assert.equal(sum.block.tokens, 340);
});

/** One million of each kind of token, so a cost reads as the rates summed. */
const million = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 0, cacheWrite1h: 0 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('the Claude 5 family is priced: Haiku 5.5, Sonnet 5.5, Opus 5.5 and Fable 5.1', () => {
  // input + output + cache reads, $ per million (platform.claude.com pricing).
  close(costOf(million, 'claude-haiku-5-5'), 0.1 + 0.5 + 0.01);
  close(costOf(million, 'claude-sonnet-5-5'), 2 + 10 + 0.1);
  close(costOf(million, 'claude-opus-5-5'), 4 + 20 + 0.2);
  close(costOf(million, 'claude-fable-5-1'), 10 + 50 + 0.25);
  // What `claude -p --model haiku` resolves to has a price now.
  assert.notEqual(costOf(bucket(), 'claude-haiku-5-5'), null);
});

test('a family alias or a versioned name not in the table takes the latest known price of its family', () => {
  for (const family of ['haiku', 'sonnet', 'opus', 'fable']) {
    const latest = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-1' }[family];
    assert.equal(costOf(million, `claude-${family}`), costOf(million, latest), `claude-${family}`);
    assert.equal(costOf(million, `claude-${family}-9-9`), costOf(million, latest), `claude-${family}-9-9`);
    assert.equal(costOf(million, `claude-${family}-9-9-20270101`), costOf(million, latest), 'dated snapshot of a new version');
  }
  // Listed versions keep their own prices.
  close(costOf(million, 'claude-haiku-4-5'), 1 + 5 + 0.1);
  close(costOf(million, 'claude-sonnet-4-6'), 3 + 15 + 0.3);
  // Not a known family: still unpriced, not guessed.
  assert.equal(costOf(million, 'claude-future-model'), null);
  assert.equal(costOf(million, 'claude-haikus'), null);
});

test('the project picked stays listed and named with nothing in the range, and the days follow the range', () => {
  const sum = summarize(report(bucket({ hour: now - 3 * 86400 })), state, { days: 1, project: 'p', now });
  assert.deepEqual(sum.projects.map((p) => [p.label, p.cost]), [['Project', 0]]);
  assert.equal(summarize(report(), state, { days: 1, project: 'cwd:/x/notes', now }).projects[0].label, 'notes');
  assert.deepEqual([1, 7, 30].map((days) => summarize(report(), state, { days, now }).daily.length), [7, 7, 30]);
});

test('two machines count as one: each log by its own machine\'s paths, a shared project in one row', () => {
  const both = {
    ...state,
    agents: { ...state.agents, r: { id: 'r', kind: 'claude', session_id: 'far', worktree_id: 'pw', name: 'On pc' } },
    projects: { ...state.projects, pp: { id: 'pp', name: 'Project', repo_path: '/repo' }, q: { id: 'q', name: 'Farm', repo_path: '/farm' } },
    worktrees: { ...state.worktrees, pw: { id: 'pw', project_id: 'pp', path: '/repo', branch: 'fix', is_main: false }, qw: { id: 'qw', project_id: 'q', path: '/farm', is_main: true } },
    machineOf: { r: 'pc', pp: 'pc', q: 'pc', pw: 'pc', qw: 'pc' },
  };
  const source = (status, files) => ({ source: 'claude', roots: ['~/.claude'], files, status, detail: null });
  const here = { ...report(bucket(), bucket({ cwd: '/farm', session: 'x' })), sources: [source('empty', 0)] };
  const pc = { ...report(bucket({ session: 'far' }), bucket({ cwd: '/farm', session: 'y' }), bucket({ cwd: '/tmp', session: 'z' })), sources: [source('available', 4)] };
  const merged = mergeReports([{ machine: null, report: here }, { machine: 'pc', report: pc }]);
  assert.equal(merged.files, 2);
  assert.deepEqual(merged.sources.map((s) => [s.status, s.files, s.roots]), [['available', 4, ['~/.claude', 'pc: ~/.claude']]]);
  const sum = summarize(merged, both, { days: 7, now, listed: (id) => (id === 'pp' ? 'p' : id) });
  assert.equal(sum.range.tokens, 170 * 5);
  // /farm here is no project of this machine's, though pc has one there.
  assert.deepEqual(sum.projects.map((p) => [p.key, p.tokens / 170]).sort(), [['cwd:/farm', 1], ['cwd:pc:/tmp', 1], ['p', 2], ['q', 1]]);
  assert.equal(sum.tasks.find((t) => t.agent?.id === 'r').where, 'Project · fix · pc');
  assert.equal(mergeReports([{ machine: null, report: here }]), here);
});

test('today is set against yesterday up to this hour, and 7 days against the 7 before', () => {
  const h = 3600, d = 86400;
  const data = report(bucket(), bucket({ hour: now - d - h }), bucket({ hour: now - d + h }), bucket({ hour: now - 7 * d - h }), bucket({ hour: now - 7 * d + h }), bucket({ hour: now - 15 * d }));
  const sum = summarize(data, state, { days: 7, now });
  assert.equal(sum.yesterday.tokens, 170);
  assert.equal(sum.before.tokens, 170);
  assert.equal(sum.range.tokens, 170 * 3);
});
