import test from 'node:test';
import assert from 'node:assert/strict';

const { parseHookEvent, reportOf, isExit, failStep, hookTurn } = await import('../src/nebula/statusHooks.ts');
const { shown } = await import('../src/nebula/programStatus.ts');
const { errorFlag } = await import('../src/nebula/stuck.ts');

const ev = (over) => ({ at: 1000, agent: 'a1', event: 'StopFailure', ...over });

test('a log line is read only with a known event, a time and an agent', () => {
  assert.deepEqual(parseHookEvent(ev({ error: 'rate_limit', extra: 1, tool: '' })), {
    at: 1000, agent: 'a1', event: 'StopFailure', error: 'rate_limit',
  });
  assert.equal(parseHookEvent(ev({ event: 'Stop' })), null);
  assert.equal(parseHookEvent(ev({ agent: ' ' })), null);
  assert.equal(parseHookEvent(ev({ at: '1000' })), null);
  assert.equal(parseHookEvent('StopFailure'), null);
  assert.equal(parseHookEvent(null), null);
});

test('a failed turn reads as an error with its reason; a sign-in failure as needing sign-in', () => {
  assert.deepEqual(reportOf(ev({ error: 'rate_limit' })), { state: 'error', msg: 'Stopped: hit a rate limit' });
  assert.deepEqual(reportOf(ev({ error: 'weird_thing' })), { state: 'error', msg: 'Stopped: weird thing' });
  assert.deepEqual(reportOf(ev({})), { state: 'error', msg: 'Stopped: the turn failed' });
  assert.deepEqual(reportOf(ev({ error: 'authentication_failed' })), { state: 'blocked', kind: 'auth', msg: 'Sign in again to go on' });
});

test('an MCP question needs you, with the question; its answer puts it back to work', () => {
  assert.deepEqual(reportOf(ev({ event: 'Elicitation', server: 'linear', message: 'Which team?' })), {
    state: 'blocked', kind: 'question', msg: 'Which team?',
  });
  assert.equal(reportOf(ev({ event: 'Elicitation', server: 'linear' })).msg, 'linear is asking for input');
  assert.deepEqual(reportOf(ev({ event: 'ElicitationResult' })), { state: 'working' });
  assert.equal(reportOf(ev({ event: 'PostToolUseFailure' })), null);
});

test('a hook report holds at once over an older nebula status', () => {
  const a = { status: 'running', status_changed_at: 500, alive: true };
  const hook = { state: 'blocked', kind: 'question', msg: 'Which team?', at: 1000, source: 'hook' };
  assert.deepEqual(shown(a, hook, 1001), { status: 'needs_feedback', reason: 'question', msg: 'Which team?', takeover: true });
  // The same from the terminal waits out nebula's 2 minutes.
  assert.equal(shown(a, { ...hook, source: 'osc' }, 1001).takeover, false);
  // nebula's news after the hook wins.
  assert.equal(shown({ ...a, status_changed_at: 2000 }, hook, 2001).takeover, false);
});

test('only a session end that means the CLI exited counts', () => {
  for (const reason of ['prompt_input_exit', 'logout', 'other', 'bypass_permissions_disabled']) {
    assert.equal(isExit(ev({ event: 'SessionEnd', reason })), true, reason);
  }
  assert.equal(isExit(ev({ event: 'SessionEnd' })), true);
  assert.equal(isExit(ev({ event: 'SessionEnd', reason: 'clear' })), false);
  assert.equal(isExit(ev({ event: 'SessionEnd', reason: 'resume' })), false);
  assert.equal(isExit(ev({ reason: 'other' })), false);
});

test('three of the same failed tool call this turn raise the same-error flag', () => {
  const fails = [900, 1100, 1200, 1300].map((at) =>
    failStep(ev({ event: 'PostToolUseFailure', tool: 'Bash', error: `Error: ENOENT /tmp/run-${at}/out.txt`, at })),
  );
  // The one before the turn started doesn't count.
  const turn = hookTurn(fails, 1000);
  assert.equal(turn.steps.length, 3);
  assert.match(errorFlag(turn).reason, /^Same error 3 times: Error: ENOENT out\.txt/);
  assert.equal(errorFlag(hookTurn(fails, 1150)), null);
  assert.equal(hookTurn(fails, 5000), null);
  assert.equal(failStep(ev({})), null);
});
