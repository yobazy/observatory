import test from 'node:test';
import assert from 'node:assert/strict';
import { countsLine, doingLine, failedReason, heldAtPrompt, liveStep, merge, runSucceeded, stepCounts, stepExit, stepTook, stepsLine, stepsSentence, thoughtLine, toolName } from '../src/nebula/transcript.ts';

const e = (n, kind = 'claude', text = `e${n}`) => ({ n, kind, text, at: 0, steps: [] });
const s = (tool, target = '', ok = true) => ({ tool, target, ok });

test('a thread is held at its prompt once its turn ends after it went running', () => {
  const running = { status: 'running', status_changed_at: 1000 };
  assert.equal(heldAtPrompt(running, 2000), true, 'subagents out');
  assert.equal(heldAtPrompt(running, 900), false, 'a new turn, its prompt not logged yet');
  assert.equal(heldAtPrompt(running, null), false, 'mid-turn');
  assert.equal(heldAtPrompt(running, undefined), false, 'codex, a mock, or no log');
  assert.equal(heldAtPrompt({ ...running, status: 'finished' }, 2000), false, 'just finished');
  // Sending while held changes no status: only the log can say it landed.
  assert.equal(heldAtPrompt(running, 2000, 3000, 4000), false, 'a prompt just went in');
  assert.equal(heldAtPrompt(running, 5000, 3000, 6000), true, 'that turn ended too');
  assert.equal(heldAtPrompt(running, 2000, 3000, 64_000), true, 'the CLI swallowed it');
});

test('new entries replace the ones from where they start', () => {
  const prev = [e(0), e(1), e(2, 'steps')];
  const next = [{ ...e(2, 'steps'), steps: [s('Read')] }, e(3)];
  assert.deepEqual(merge(prev, next, 0).map((x) => x.n), [0, 1, 2, 3]);
  assert.equal(merge(prev, next, 0)[2].steps.length, 1);
});

test('entries no longer kept fall away', () => {
  assert.deepEqual(merge([e(0), e(1)], [e(2)], 1).map((x) => x.n), [1, 2]);
  assert.deepEqual(merge([e(0), e(1)], [], 1).map((x) => x.n), [1]);
});

test('a run of tool calls reads as one line', () => {
  assert.equal(
    stepsLine([s('Read', '/r/a.ts'), s('Grep'), s('Edit', '/r/src/sync.ts'), s('Edit', '/r/src/sync.ts'), s('Bash', 'npm test', false)]),
    'Read 2 files, edited sync.ts, ran npm test, 1 failed',
  );
  assert.equal(stepsLine([s('Edit', '/a'), s('Write', '/b'), s('Edit', '/c'), s('Bash', 'x'), s('Bash', 'y')]), 'Edited 3 files, ran 2 commands');
  assert.equal(stepsLine([s('mcp__x__y')]), 'Used 1 tool');
  assert.equal(stepsLine([s('Read'), s('NotebookRead')]), 'Read 1 file, used 1 other tool');
  assert.equal(stepsLine([s('Read'), s('TaskUpdate')]), 'Read 1 file, updated the plan');
});

test('deleting or publishing an artifact is said, not counted as a tool', () => {
  assert.equal(
    stepsLine([s('Bash', 'sed -i x a.js'), s('Artifact', 'delete https://claude.ai/artifact/x')]),
    'Ran sed -i x a.js, deleted an artifact',
  );
  assert.equal(stepsLine([s('Artifact', 'publish /t/a.html'), s('Artifact', 'publish /t/b.html')]), 'Published 2 artifacts');
  assert.equal(stepsLine([s('Artifact', 'read https://claude.ai/artifact/x')]), 'Used 1 tool');
  assert.equal(stepsLine([s('Artifact', 'delete https://claude.ai/artifact/x', false)]), 'Used 1 tool');
});

test('the step under way is said as what it is doing', async () => {
  const { doingLine } = await import('../src/nebula/transcript.ts');
  const s = (tool, target = '') => ({ tool, target, ok: null });
  assert.equal(doingLine(s('Edit', '/r/src/sync.ts')), 'Editing sync.ts');
  assert.equal(doingLine(s('Bash', 'npm test\nmore')), 'Running npm test');
  assert.equal(doingLine(s('Grep', 'foo')), 'Looking through files');
  assert.equal(doingLine(s('mcp__pencil__execute')), 'Using execute');
  assert.equal(doingLine(s('Artifact', 'delete https://claude.ai/artifact/x')), 'Deleting an artifact');
});

test('working lines skip the cd and shorten mcp names', async () => {
  const { doingLine } = await import('../src/nebula/transcript.ts');
  assert.equal(doingLine({ tool: 'Bash', target: 'cd /a/b && npm test', ok: null }), 'Running npm test');
  assert.equal(stepsLine([{ tool: 'Read', target: '/a/b/x.ts', ok: true }, { tool: 'Bash', target: 'cd /a/b && npm test', ok: true }]), 'Read 1 file, ran npm test');
  // The command on the line after the cd.
  assert.equal(stepsLine([{ tool: 'Bash', target: 'cd /a/b &&\nnpm test', ok: true }]), 'Ran npm test');
  assert.equal(doingLine({ tool: 'Bash', target: 'cd /a/b &&\n  npm test', ok: null }), 'Running npm test');
  // Nothing after it at all: said as a command, never "ran " with nothing.
  assert.equal(stepsLine([{ tool: 'Bash', target: 'cd /a/b && ', ok: true }]), 'Ran a command');
  assert.equal(doingLine({ tool: 'mcp__claude_ai_Gmail__send_message', target: '', ok: null }), 'Using send message');
});

test('finding in the thread ignores case and doesn\'t overlap', async () => {
  const { findAll } = await import('../src/nebula/transcript.ts');
  assert.deepEqual(findAll('Sync the sync, SYNC', 'sync'), [0, 9, 15]);
  assert.deepEqual(findAll('aaaa', 'aa'), [0, 2]);
  assert.deepEqual(findAll('abc', ''), []);
});

test('the working line says how long the turn has run', async () => {
  const { clock } = await import('../src/nebula/transcript.ts');
  assert.equal(clock(45.9), '45s');
  assert.equal(clock(80), '1m 20s');
  assert.equal(clock(3900), '1h 5m');
  assert.equal(clock(-3), '0s');
});

test('the step under way is sorted for the working line\'s cat', async () => {
  const { actOf } = await import('../src/nebula/transcript.ts');
  const s = (tool) => ({ tool, target: '', ok: null });
  assert.equal(actOf(s('Write')), 'edit');
  assert.equal(actOf(s('Grep')), 'read');
  assert.equal(actOf(s('Bash')), 'run');
  assert.equal(actOf(s('WebSearch')), 'web');
  assert.equal(actOf(s('Agent')), 'wait');
  assert.equal(actOf(s('mcp__pencil__execute')), 'other');
});

test('a command you run comes before a backgrounded step left open in the log', () => {
  const steps = (step) => [{ n: 0, kind: 'steps', text: '', at: 0, steps: [step] }];
  const old = { tool: 'Bash', target: 'deploy', ok: null, detail: 'moved to the background' };
  assert.equal(liveStep(steps(old), false), old);
  assert.equal(liveStep(steps(old), true), null);
  assert.equal(liveStep(steps({ ...old, ok: true }), false), null);
  assert.equal(liveStep([{ n: 0, kind: 'you', text: 'hi', at: 0, steps: [] }], false), null);
  assert.equal(liveStep(undefined, false), null);
});

test('a step group says what it did in one sentence, and what it is doing while live', () => {
  const steps = [s('Read', '/r/a.ts'), s('Read', '/r/b.ts'), s('Bash', 'npm test', false), s('Bash', 'npm run lint')];
  assert.equal(stepsSentence(steps), 'Read 2 files, ran 2 commands', 'failures are counted beside it');
  assert.deepEqual(stepCounts(steps), { failed: 1, interrupted: 0 });
  assert.equal(stepsSentence([s('Read'), s('Edit', '/r/x.ts'), s('Bash', 'npm test', null)], true), 'Reading 1 file, editing x.ts, running npm test');
  assert.equal(stepsSentence([s('WebSearch'), s('mcp__a__b')], true), 'Searching the web, using 1 other tool');
  assert.equal(stepsSentence([], true), 'Working');
  assert.equal(stepsSentence([]), 'Worked');
  assert.equal(stepCounts([s('Read', '', false), s('Edit', '', null)]).failed, 1, 'any tool can fail, not only commands');
  assert.equal(stepsSentence([s('Read'), s('TodoWrite'), s('TodoWrite')]), 'Read 1 file, updated the plan');
  assert.equal(stepsSentence([s('TodoWrite')], true), 'Updating the plan');
  assert.equal(stepsSentence([s('TaskCreate'), s('TaskCreate'), s('TaskUpdate'), s('TaskList'), s('TaskGet')]), 'Updated the plan', 'the Task tools too');
  assert.equal(stepsSentence([s('Read'), s('TaskUpdate')], true), 'Reading 1 file, updating the plan');
  assert.equal(doingLine(s('TaskCreate', 'Run the tests', null)), 'Updating the plan');
});

test('thinking says how long it took', () => {
  assert.equal(thoughtLine(12), 'Thought for 12s');
  assert.equal(thoughtLine(130), 'Thought for 2m 10s');
  assert.equal(thoughtLine(0), 'Thought for 1s', 'never less than a second');
  assert.equal(thoughtLine(null), 'Thought');
  assert.equal(thoughtLine(undefined), 'Thought');
});

test('a command says how long it took', () => {
  const at = (startMs, endMs) => ({ ...s('Bash', 'x'), startMs, endMs });
  assert.equal(stepTook(at(1000, 1340)), '340ms');
  assert.equal(stepTook(at(1000, 13_500)), '12s');
  assert.equal(stepTook(at(0, 130_000)), '2m 10s');
  assert.equal(stepTook(s('Bash', 'x')), null, 'no times logged');
  assert.equal(stepTook({ ...s('Bash', 'x'), startMs: 5 }), null, 'still running');
  assert.equal(stepTook(at(9, 5)), null, 'clocks out of order');
});

test('a command shows its exit code only when it failed', () => {
  const ran = (exit) => ({ ...s('Bash', 'x'), exit });
  assert.equal(stepExit(ran(1)), 'exit 1');
  assert.equal(stepExit(ran(127)), 'exit 127');
  assert.equal(stepExit(ran(0)), null, 'a passing command shows only its time');
  assert.equal(stepExit(s('Bash', 'x')), null, 'backgrounded or still running');
});

test('a run counts what failed apart from what Stop cut short', () => {
  const cut = { ...s('Bash', 'npm test', false), interrupted: true };
  const pending = { ...s('Read', '/r/a.ts', null), interrupted: true };
  const steps = [s('Bash', 'npm run lint', false), s('Bash', 'npm run build', false), cut, pending, s('Read')];
  assert.deepEqual(stepCounts(steps), { failed: 2, interrupted: 2 });
  assert.equal(countsLine(stepCounts(steps)), '2 failed, 2 interrupted');
  assert.equal(countsLine({ failed: 0, interrupted: 1 }), '1 interrupted');
  assert.equal(countsLine({ failed: 0, interrupted: 0 }), '');
  assert.equal(stepsLine([s('Bash', 'a', false), cut]), 'Ran 2 commands, 1 failed', 'the stopped one did not fail');
});

test('a run is checked only once it settled with every call reporting success', () => {
  assert.equal(runSucceeded([s('Read'), s('Bash', 'x')], false), true);
  assert.equal(runSucceeded([s('Read'), s('Bash', 'x', null)], false), false, 'one never reported');
  assert.equal(runSucceeded([s('Read')], true), false, 'still running');
  assert.equal(runSucceeded([{ ...s('Bash', 'x', false), interrupted: true }], false), false, 'cut short is not success');
});

test('a folded failure says the last line its last failed call printed', () => {
  const failed = { ...s('Bash', 'npm test', false), detail: 'ok 1\nnot ok 2 - sync\n\n', exit: 1 };
  assert.equal(failedReason([s('Read'), failed, s('Bash', 'echo hi')]), 'not ok 2 - sync');
  assert.equal(failedReason([{ ...s('Bash', 'false', false), exit: 2 }]), 'exit 2', 'nothing printed: its exit code');
  assert.equal(failedReason([{ ...s('Bash', 'x', false), interrupted: true, detail: 'cut' }]), null);
});

test('an mcp tool is named by its server and its tool', () => {
  assert.equal(toolName('mcp__github__create_issue'), 'github / create_issue');
  assert.equal(toolName('mcp__claude_ai_Gmail__send_message'), 'claude_ai_Gmail / send_message');
  assert.equal(toolName('Bash'), 'Bash');
});

test('polling picks up a tool image on the last entry without changing reply numbers', () => {
  const entries = [e(0, 'you'), e(1, 'steps')];
  const updated = merge(entries, [{ ...entries[1], images: ['/mnt/data/x.png'] }, e(2)], 0);
  assert.deepEqual(updated[1].images, ['/mnt/data/x.png']);
  assert.equal(updated[2].n, 2);
  assert.equal(merge(updated, structuredClone(updated), 0), updated);
});

test('the working line says all of a one-line command, but not of one behind a cd or running on to more lines', async () => {
  const { saidWhole } = await import('../src/nebula/transcript.ts');
  const bash = (target) => ({ tool: 'Bash', target, ok: null });
  assert.equal(saidWhole(bash('npm run e2e')), true);
  assert.equal(saidWhole(bash('cd /r/app && npm run e2e')), false);
  assert.equal(saidWhole(bash('npm test\nnpm run lint')), false);
  assert.equal(saidWhole(bash(`npm run e2e -- --grep ${'checkout '.repeat(12)}--reporter list`)), false);
  assert.equal(saidWhole(bash("python3 - <<'E'\nprint(1)\nE")), false);
  assert.equal(saidWhole({ tool: 'Edit', target: '/r/src/sync.ts', ok: null }), true);
});
