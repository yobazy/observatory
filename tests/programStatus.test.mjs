import test from 'node:test';
import assert from 'node:assert/strict';

const {
  createScanner,
  parseBody,
  PROBE_REPLY,
  pickLive,
  shown,
  isQuiet,
  isInterruptKey,
  screenSaysInterrupted,
  latin1,
  QUIET_MS,
  TAKEOVER_MS,
  reportTime,
} = await import('../src/nebula/programStatus.ts');

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const osc = (body, end = '\x07') => `\x1b]7501;${body}${end}`;

test('the probe reply names every state and kind, ended by ST', () => {
  assert.equal(PROBE_REPLY, '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\');
});

test('a report with a reason and a base64 line is read whole', () => {
  const scan = createScanner();
  const events = scan(`hello ${osc(`state=blocked:kind=permission:msg=${b64('Run npm test?')}`)} world`);
  assert.deepEqual(events, [{ type: 'report', report: { state: 'blocked', kind: 'permission', msg: 'Run npm test?' } }]);
});

test('a sequence split anywhere across chunks comes out once, at its end', () => {
  const whole = `ab${osc(`state=working:msg=${b64('Editing app.ts')}`, '\x1b\\')}cd`;
  for (let cut = 1; cut < whole.length; cut++) {
    const scan = createScanner();
    const events = [...scan(whole.slice(0, cut)), ...scan(whole.slice(cut))];
    assert.deepEqual(events, [{ type: 'report', report: { state: 'working', msg: 'Editing app.ts' } }], `cut at ${cut}`);
  }
});

test('the probe, a new prompt and a reset are told apart, across chunks too', () => {
  const scan = createScanner();
  assert.deepEqual(scan('\x1b]75'), []);
  assert.deepEqual(scan('01;?\x07\x1b]133'), [{ type: 'probe' }]);
  assert.deepEqual(scan(';A\x07x\x1bc'), [{ type: 'prompt' }, { type: 'reset' }]);
});

test('malformed input: unknown state, bad base64, control characters, a cancelled sequence', () => {
  assert.equal(parseBody('state=sleeping'), null);
  assert.equal(parseBody('kind=permission'), null);
  assert.equal(parseBody(`state=working:msg=${b64('a\u0007b')}`), null);
  assert.equal(parseBody('state=working:msg=A'), null);
  assert.equal(parseBody(`state=working:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`), null);
  assert.equal(parseBody('state=working:id=a//b'), null);
  // A bad pair is skipped; kind only counts with blocked.
  assert.deepEqual(parseBody('state=working:Bad=1:kind=permission:x'), { state: 'working' });
  assert.deepEqual(parseBody('state=blocked:kind=wizard'), { state: 'blocked' });
  assert.deepEqual(parseBody('state=working:progress=0042'), { state: 'working', progress: 42 });
  const scan = createScanner();
  assert.deepEqual(scan(`\x1b]7501;state=working\x18${osc('state=done')}`), [{ type: 'report', report: { state: 'done' } }]);
});

test('another escape ends a sequence and is read itself', () => {
  const scan = createScanner();
  assert.deepEqual(scan(`\x1b]7501;state=done\x1b]7501;?\x07`), [{ type: 'report', report: { state: 'done' } }, { type: 'probe' }]);
});

test('a sequence past the cap with no end is dropped, and what follows still reads', () => {
  const scan = createScanner();
  assert.deepEqual(scan(`\x1b]7501;state=working:msg=${'A'.repeat(5000)}`), []);
  assert.deepEqual(scan(osc('state=done')), [{ type: 'report', report: { state: 'done' } }]);
});

test('output bytes read as one char each, so split UTF-8 never breaks a sequence', () => {
  const bytes = new Uint8Array([0xe2, 0x9c, 0x93, 0x1b, 0x5d]);
  assert.equal(latin1(bytes).length, 5);
});

const T = 1_000_000_000;
const live = (state, at, extra = {}) => ({ state, at, source: 'osc', ...extra });

test('nebula wins; an agreeing report adds its reason and line', () => {
  const a = { status: 'needs_feedback', status_changed_at: T, alive: true };
  assert.deepEqual(shown(a, live('blocked', T + 50, { kind: 'question', msg: 'Which DB?' }), T + 1000), {
    status: 'needs_feedback', reason: 'question', msg: 'Which DB?', takeover: false,
  });
  // A disagreeing report within 2 minutes changes nothing.
  assert.deepEqual(shown({ ...a, status: 'running' }, live('blocked', T + 50, { kind: 'permission' }), T + 60_000), {
    status: 'running', reason: null, msg: null, takeover: false,
  });
});

test('a report takes over once nebula has been silent for 2 minutes', () => {
  const a = { status: 'running', status_changed_at: T, alive: true };
  const r = live('blocked', T + 10_000, { kind: 'auth' });
  assert.equal(shown(a, r, T + TAKEOVER_MS - 1).takeover, false);
  assert.deepEqual(shown(a, r, T + TAKEOVER_MS), { status: 'needs_feedback', reason: 'auth', msg: null, takeover: true });
  // A report from before nebula's last change never takes over.
  assert.equal(shown(a, live('blocked', T - 60_000), T + 10 * TAKEOVER_MS).takeover, false);
  // Nor on a thread whose session is gone.
  assert.equal(shown({ ...a, alive: false }, r, T + TAKEOVER_MS).takeover, false);
});

test('a report read from replayed scrollback or the first tail at launch adds its reason but never takes over', () => {
  const running = { status: 'running', status_changed_at: T, alive: true };
  const now = T + 10 * TAKEOVER_MS;
  // Read live, an old "blocked" would be dated now and take over the running thread.
  assert.equal(shown(running, live('blocked', reportTime(false, now, T), { kind: 'permission' }), now + TAKEOVER_MS).takeover, true);
  // From the past, it's dated at nebula's last change: no takeover, however long it waits.
  const old = live('blocked', reportTime(true, now, T), { kind: 'permission' });
  assert.equal(old.at, T);
  assert.equal(shown(running, old, now + 10 * TAKEOVER_MS).takeover, false);
  // Agreeing with nebula, it still says why.
  const waiting = { status: 'needs_feedback', status_changed_at: T, alive: true };
  assert.equal(shown(waiting, old, now).reason, 'permission');
  // Never dated later than now, nor from an unknown thread as anything but old.
  assert.equal(reportTime(true, now, now + 5), now);
  assert.equal(reportTime(true, now, undefined), 0);
});

test('an error report reads as finished with the error reason', () => {
  const a = { status: 'finished', status_changed_at: T, alive: true };
  assert.equal(shown(a, live('error', T + 1, { msg: 'rate limited' }), T + 5).reason, 'error');
});

test('a hook report wins over the terminal unless the terminal is 2 minutes newer', () => {
  const hook = { state: 'blocked', kind: 'permission', at: T, source: 'hook' };
  assert.equal(pickLive(hook, live('working', T + 1000)), hook);
  assert.equal(pickLive(hook, live('working', T + TAKEOVER_MS)).source, 'osc');
  assert.equal(pickLive(undefined, live('done', T)).state, 'done');
});

test('a waiting or failed report holds however old it is; only a working one goes stale', () => {
  const waiting = { status: 'needs_feedback', status_changed_at: T, alive: true };
  const asked = live('blocked', T + 50, { kind: 'permission', msg: 'Run npm test?' });
  assert.deepEqual(shown(waiting, asked, T + 3 * QUIET_MS), { status: 'needs_feedback', reason: 'permission', msg: 'Run npm test?', takeover: false });
  // An MCP question shown over nebula's "running" stays up while you're away.
  const running = { status: 'running', status_changed_at: T, alive: true };
  const hook = { state: 'blocked', kind: 'question', at: T + 1000, source: 'hook' };
  assert.deepEqual(shown(running, hook, T + 3 * QUIET_MS), { status: 'needs_feedback', reason: 'question', msg: null, takeover: true });
  assert.equal(shown(running, live('error', T + 1000), T + 3 * QUIET_MS).takeover, true);
  // "Working" said 30 minutes ago says nothing about now.
  const done = { status: 'finished', status_changed_at: T, alive: true };
  assert.equal(shown(done, live('working', T + 1000), T + 1000 + QUIET_MS - 1).takeover, true);
  assert.equal(shown(done, live('working', T + 1000), T + 1000 + QUIET_MS).takeover, false);
});

test('working with no activity for 30 minutes is quiet; other states never are', () => {
  assert.equal(isQuiet('running', T, T + QUIET_MS - 1), false);
  assert.equal(isQuiet('running', T, T + QUIET_MS), true);
  assert.equal(isQuiet('needs_feedback', T, T + 10 * QUIET_MS), false);
  assert.equal(isQuiet('finished', T, T + 10 * QUIET_MS), false);
});

test('an interrupt is a lone Escape or Ctrl-C, confirmed by the screen', () => {
  assert.equal(isInterruptKey('\x1b'), true);
  assert.equal(isInterruptKey('\x03'), true);
  assert.equal(isInterruptKey('\x1b[A'), false);
  assert.equal(isInterruptKey('q'), false);
  assert.equal(screenSaysInterrupted(['> fix it', '  ⎿  Interrupted · What should Claude do instead?', '>']), true);
  assert.equal(screenSaysInterrupted(['■ Conversation interrupted - tell the model what to do differently']), true);
  assert.equal(screenSaysInterrupted(['● Reading files…', '  esc to interrupt']), false);
  // An earlier turn's "Interrupted", well up the screen, doesn't count.
  assert.equal(screenSaysInterrupted(['⎿  Interrupted', '> next', '● Bash(npm test)', '  ⎿  running', '', '', '✻ Working… (esc to interrupt)']), false);
});
