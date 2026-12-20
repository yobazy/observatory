import test from 'node:test';
import assert from 'node:assert/strict';

const {
  parseDone,
  parseAskLead,
  doneLine,
  askLeadLine,
  replyMessage,
  escalation,
  escalationLine,
  withWorkerRules,
  reportText,
  ESCALATE_GRACE_MS,
  canReport,
  currentExit,
} = await import('../src/nebula/workerReport.ts');
const { parseActions, decide, runActions, reportLine, withoutActions } = await import('../src/nebula/leadActions.ts');
const { buildStartingPrompt, newTaskBatch } = await import('../src/nebula/batch.ts');
const { eventText } = await import('../src/nebula/projectChat.ts');

test('a DONE line reads with its outcome, summary, evidence and blockers', () => {
  const reply = [
    'Fixed it.',
    '```',
    'DONE failed: this one is in a fence',
    '```',
    '- DONE done: Stopped the bottom edge clipping | evidence: #12, npm test 48 pass | blockers: none',
  ].join('\n');
  assert.deepEqual(parseDone(reply), {
    outcome: 'done',
    summary: 'Stopped the bottom edge clipping',
    evidence: '#12, npm test 48 pass',
  });
  assert.deepEqual(parseDone('**DONE** blocked: need the API key | blockers: the staging key'), {
    outcome: 'blocked', summary: 'need the API key', blockers: 'the staging key',
  });
});

test('the last DONE line counts; a malformed one or none is no report', () => {
  assert.equal(parseDone('DONE done: first\nDONE failed: second').outcome, 'failed');
  assert.equal(parseDone('DONE finished: nope'), null);
  assert.equal(parseDone('DONE done:'), null);
  assert.equal(parseDone('all done here'), null);
  assert.equal(parseDone('```\nDONE done: fenced\n```'), null);
});

test('ASK LEAD lines outside fences are the questions', () => {
  assert.deepEqual(parseAskLead('Hmm.\nASK LEAD: Postgres or SQLite?\n```\nASK LEAD: no\n```'), ['Postgres or SQLite?']);
  assert.deepEqual(parseAskLead('ask lead: lower case is prose'), []);
});

test('the lead hears the report, the question and the stop in one line each, at most 300 characters', () => {
  assert.equal(
    doneLine('Fix login', 'fix-login', 'a1', { outcome: 'done', summary: 'fixed it', evidence: '#12' }),
    '[observatory] DONE done: Fix login on fix-login (agent a1): fixed it | evidence: #12',
  );
  assert.equal(
    askLeadLine('Fix login', 'a1', 'Which DB?'),
    '[observatory] ASK from Fix login (agent a1): Which DB? Answer with REPLY a1: <answer>',
  );
  const long = askLeadLine('T', 'a1', 'q'.repeat(500));
  assert.equal(long.length, 300);
  assert.ok(long.endsWith('Answer with REPLY a1: <answer>'));
  assert.ok(doneLine('T', 'b', 'a1', { outcome: 'done', summary: 'x'.repeat(500) }).length <= 300);
  assert.match(escalationLine('exited', 'Fix login', 'fix-login', 'a1'), /^\[observatory\] exited: Fix login on fix-login \(agent a1\): its session exited without a DONE report/);
  assert.equal(replyMessage('  SQLite.  '), 'Your lead answers: SQLite.');
});

test('the chat says each new line in plain words', () => {
  assert.equal(eventText(doneLine('Fix login', 'fix-login', 'a1', { outcome: 'blocked', summary: 'needs a key', blockers: 'key' })), 'Fix login is blocked: needs a key');
  assert.equal(eventText(askLeadLine('Fix login', 'a1', 'Which DB?')), 'Fix login asks: Which DB?');
  assert.equal(eventText(escalationLine('lost', 'Fix login', 'fix-login', 'a1')), 'Fix login is gone without a report');
  assert.equal(eventText('[observatory] sent your answer to a1', () => 'Fix login'), 'Answered Fix login');
  assert.equal(reportText({ outcome: 'failed', summary: 'no access' }), 'Failed: no access');
});

test('escalation waits out the grace, then says exited or lost, once', () => {
  const T = 1_000_000;
  const live = { agent: { archived: false, status: 'terminated' }, reported: false };
  assert.equal(escalation({ ...live, exitedAt: T }, T + ESCALATE_GRACE_MS - 1), null);
  assert.equal(escalation({ ...live, exitedAt: T }, T + ESCALATE_GRACE_MS), 'exited');
  assert.equal(escalation({ ...live, goneAt: T }, T + ESCALATE_GRACE_MS), 'lost');
  assert.equal(escalation({ agent: undefined, reported: false, goneAt: T, exitedAt: T }, T + ESCALATE_GRACE_MS), 'lost');
  assert.equal(escalation({ ...live, exitedAt: T, reported: true }, T + 10 * ESCALATE_GRACE_MS), null);
  assert.equal(escalation({ ...live, exitedAt: T, escalated: 'exited' }, T + 10 * ESCALATE_GRACE_MS), null);
  assert.equal(escalation(live, T + 10 * ESCALATE_GRACE_MS), null);
  // A thread at rest whose session ended was put to sleep, not lost.
  assert.equal(escalation({ ...live, agent: { archived: false, status: 'finished' }, exitedAt: T }, T + 10 * ESCALATE_GRACE_MS), null);
});

test("an exit whose SessionEnd hook is stamped just before nebula's status change still counts, and escalates", () => {
  const T = 1_000_000;
  // The hook fires at T; nebula marks the thread finished 300 ms later.
  const changedAt = T + 300;
  let exitedAt = currentExit(undefined, T, changedAt);
  assert.equal(exitedAt, T);
  // It stays on the next ticks, rather than being cleared by the change it caused.
  exitedAt = currentExit(exitedAt, T, changedAt);
  assert.equal(exitedAt, T);
  const agent = { archived: false, status: 'finished', status_changed_at: changedAt };
  assert.equal(escalation({ agent, exitedAt, reported: false }, T + ESCALATE_GRACE_MS), 'exited');
  // Still running by nebula's word (it hasn't heard): an exit counts too.
  assert.equal(escalation({ agent: { ...agent, status: 'running', status_changed_at: T - 60_000 }, exitedAt: currentExit(undefined, T, T - 60_000), reported: false }, T + ESCALATE_GRACE_MS), 'exited');
});

test('an exit from before the task was woken again is over; one long after its turn ended was nebula putting it to sleep', () => {
  const T = 1_000_000;
  // Woken (a REPLY) a minute after the exit: the kept exit is cleared and the old one doesn't come back.
  assert.equal(currentExit(T, T, T + 60_000), undefined);
  assert.equal(currentExit(undefined, T, T + 60_000), undefined);
  // At rest since T, its session reaped an hour later: no escalation.
  const resting = { archived: false, status: 'finished', status_changed_at: T };
  const reaped = currentExit(undefined, T + 3_600_000, T);
  assert.equal(reaped, T + 3_600_000);
  assert.equal(escalation({ agent: resting, exitedAt: reaped, reported: false }, reaped + ESCALATE_GRACE_MS), null);
});

test('a task can report again after DONE: a report from before an exit no longer covers it', () => {
  const T = 1_000_000;
  const live = { agent: { archived: false, status: 'running', status_changed_at: T }, exitedAt: T + 1_000 };
  // Reported done at T - 5 min, nudged since (CI failed), and its CLI exited mid-turn.
  assert.equal(escalation({ ...live, reported: true, reportedAt: T - 300_000 }, T + 1_000 + ESCALATE_GRACE_MS), 'exited');
  // A report read after the exit (the turn's end, read a moment later) covers it.
  assert.equal(escalation({ ...live, reported: true, reportedAt: T + 2_000 }, T + 1_000 + ESCALATE_GRACE_MS), null);
  // Reported when its turn ended at T, and its session closed 10 s later: it had reported, so no "exited".
  const closed = { agent: { archived: false, status: 'finished', status_changed_at: T }, exitedAt: T + 10_000 };
  assert.equal(escalation({ ...closed, reported: true, reportedAt: T + 2_000 }, T + 10_000 + ESCALATE_GRACE_MS), null);
  // The same close with only an earlier turn's report (the exit ended this one) still escalates.
  assert.equal(escalation({ ...closed, reported: true, reportedAt: T - 300_000 }, T + 10_000 + ESCALATE_GRACE_MS), 'exited');
  // A gone thread with any report isn't lost.
  assert.equal(escalation({ agent: undefined, goneAt: T, reported: true, reportedAt: T - 300_000 }, T + ESCALATE_GRACE_MS), null);
});

test("tasks on CLIs whose replies can't be read aren't asked for a DONE report", () => {
  assert.equal(canReport('claude'), true);
  assert.equal(canReport('codex'), true);
  for (const kind of ['cursor', 'gemini', 'my-harness', null, undefined]) assert.equal(canReport(kind), false);
  const task = newTaskBatch({ text: 'Fix the clipping', projectId: 'p', branch: 'fix', report: true }, {}).tasks[0];
  assert.match(buildStartingPrompt(task, { kind: 'codex' }), /DONE <done/);
  assert.doesNotMatch(buildStartingPrompt(task, { kind: 'cursor' }), /DONE|ASK LEAD/);
});

test('a lead START asks its task for a report; a task you start yourself does not', () => {
  const cards = {};
  const lead = newTaskBatch({ text: 'Fix the clipping', projectId: 'p', branch: 'fix', report: true }, cards).tasks[0];
  const mine = newTaskBatch({ text: 'Fix the clipping', projectId: 'p', branch: 'fix' }, cards).tasks[0];
  assert.equal(lead.report, true);
  assert.equal(buildStartingPrompt(lead, { kind: 'claude' }), withWorkerRules('Fix the clipping'));
  assert.match(buildStartingPrompt(lead, { kind: 'claude' }), /\nDONE <done\|blocked\|failed>: /);
  assert.doesNotMatch(buildStartingPrompt(mine, { kind: 'claude' }), /DONE/);
});

const ctx = (over = {}) => ({
  level: 3,
  top: false,
  leadId: 'lead',
  projectId: 'p',
  running: 0,
  maxTasks: 2,
  hold: null,
  branches: new Set(),
  threads: { a1: { projectId: 'p' }, b1: { projectId: 'q' }, old: { projectId: 'p', archived: true } },
  nudges: () => 0,
  asked: (id) => id === 'a1' || id === 'b1' || id === 'old',
  worktrees: {},
  ...over,
});

test('REPLY is read, kept out of the chat, and goes only to a live thread of the lead\'s own project at level 3', () => {
  const [r] = parseActions('REPLY a1: Use SQLite.');
  assert.deepEqual(r, { kind: 'reply', agentId: 'a1', answer: 'Use SQLite.' });
  assert.equal(withoutActions('Sure.\nREPLY a1: Use SQLite.'), 'Sure.');
  assert.deepEqual(decide(r, ctx()), { ok: true });
  assert.equal(decide({ ...r, agentId: 'b1' }, ctx()).ok, false);
  assert.equal(decide({ ...r, agentId: 'old' }, ctx()).ok, false);
  assert.equal(decide({ ...r, agentId: 'lead' }, ctx()).ok, false);
  assert.match(decide(r, ctx({ level: 2 })).reason, /answering your tasks' questions needs Act on safe things \(3\)/);
});

test('REPLY needs an open ASK from that task, and answers it once', async () => {
  const [r] = parseActions('REPLY a1: Use SQLite.');
  // No question open: refused like any other action, with NUDGE (and its cap) the way to write.
  assert.deepEqual(decide(r, ctx({ asked: () => false })), { ok: false, reason: "it hasn't asked you anything; use NUDGE" });
  // Two answers to one question in a reply: the first goes, the second is refused.
  let open = true;
  const sent = [];
  const out = await runActions(parseActions('REPLY a1: Use SQLite.\nREPLY a1: Actually Postgres.'), {
    still: async () => null,
    context: () => ctx({ asked: (id) => id === 'a1' && open }),
    start: () => ({ why: null }),
    nudge: async () => {},
    reply: async (id, answer) => {
      sent.push(answer);
      open = false;
    },
    name: (id) => id,
    archive: () => {},
    remove: async () => {},
    merge: async () => {},
  });
  assert.deepEqual(sent, ['Use SQLite.']);
  assert.deepEqual(out.reports.map(reportLine), [
    '[observatory] sent your answer to a1',
    "[observatory] refused REPLY a1: it hasn't asked you anything; use NUDGE",
  ]);
});

test('a REPLY is sent once through the reply step and reported back', async () => {
  const sent = [];
  const out = await runActions(parseActions('REPLY a1: Use SQLite.\nREPLY b1: nope'), {
    still: async () => null,
    context: () => ctx(),
    start: () => ({ why: null }),
    nudge: async () => {},
    reply: async (id, answer) => sent.push([id, answer]),
    name: (id) => (id === 'a1' ? 'Fix login' : id),
    archive: () => {},
    remove: async () => {},
    merge: async () => {},
  });
  assert.deepEqual(sent, [['a1', 'Use SQLite.']]);
  assert.deepEqual(out.lines, ['Answered Fix login']);
  assert.deepEqual(out.reports.map(reportLine), [
    '[observatory] sent your answer to a1',
    '[observatory] refused REPLY b1: that thread is in another project',
  ]);
});

const { goneMarks, LOOK_AGAIN_MS, newsIn, readDue } = await import('../src/nebula/workerReport.ts');

/** A lead-started task watched through `looks` at its thread, [at, agent,
 *  its PR's state]; what it's escalated as by `until`. */
function watched(looks, until, rec = { at: 0 }) {
  for (const [at, agent, pr] of looks) rec = { ...rec, ...goneMarks(rec, agent, pr, at, 30_000) };
  const agent = looks.at(-1)[1];
  return escalation({ agent, goneAt: rec.goneAt, closed: rec.closed, reported: !!rec.report }, until);
}
const at = (status, archived = false) => ({ status, archived });
const T0 = 1_000_000;

test('a thread archived on purpose is never lost, its worktree removed after it or not', () => {
  // As load-management went: finished, archived by its lead 22 s on, its worktree removed later.
  assert.equal(watched([[T0, at('finished')], [T0 + 22_000, at('finished', true)]], T0 + 3_600_000), null);
  assert.equal(watched([[T0, at('finished')], [T0 + 22_000, at('finished', true)], [T0 + 26_000, undefined]], T0 + 3_600_000), null);
  // Archived by you while it still worked: your call, not a loss.
  assert.equal(watched([[T0, at('running')], [T0 + 5_000, at('running', true)], [T0 + 9_000, undefined]], T0 + 3_600_000), null);
  // At rest with its PR merged, removed by the app's clean up, never archived.
  assert.equal(watched([[T0, at('finished'), 'merged'], [T0 + 5_000, undefined]], T0 + 3_600_000), null);
});

test('a thread that vanishes mid-work is still lost, after the grace', () => {
  const gone = [[T0, at('running'), 'open'], [T0 + 5_000, undefined]];
  assert.equal(watched(gone, T0 + 5_000 + ESCALATE_GRACE_MS - 1), null);
  assert.equal(watched(gone, T0 + 5_000 + ESCALATE_GRACE_MS), 'lost');
  // Its PR merged, but it was working on something more.
  assert.equal(watched([[T0, at('running'), 'merged'], [T0 + 5_000, undefined]], T0 + 3_600_000), 'lost');
  // Finished with its PR still open and no report.
  assert.equal(watched([[T0, at('finished'), 'open'], [T0 + 5_000, undefined]], T0 + 3_600_000), 'lost');
  // Brought back from the archive and working again when it went.
  assert.equal(watched([[T0, at('finished', true)], [T0 + 5_000, at('running')], [T0 + 9_000, undefined]], T0 + 3_600_000), 'lost');
});

test('a DONE line that reaches the log just after the thread stops is read on a later look', () => {
  // The first read came too soon: it still held the reply before.
  const before = { text: 'Running the checks now.', at: 10 };
  const done = { text: 'All pushed.\n\nDONE done: #441 ready | evidence: CI passed | blockers: none', at: 12 };
  const first = newsIn(before, undefined, undefined);
  assert.deepEqual([first.report, first.question], [null, undefined]);
  const turn = T0;
  const looks = (tries, at) => ({ turn, tries, at });
  assert.equal(readDue({ readAt: undefined, turn }, T0), true);
  assert.equal(readDue({ turn, looks: looks(1, T0) }, T0 + LOOK_AGAIN_MS[0] - 1), false);
  assert.equal(readDue({ turn, looks: looks(1, T0) }, T0 + LOOK_AGAIN_MS[0]), true);
  assert.deepEqual(newsIn(done, first.key, undefined).report, { outcome: 'done', summary: '#441 ready', evidence: 'CI passed' });
  // Its looks over: not read again until it works again.
  assert.equal(readDue({ readAt: turn, turn }, T0 + 3_600_000), false);
  assert.equal(readDue({ readAt: turn, turn, stirred: true }, T0 + 3_600_000), true);
  // Every look fits inside the grace before it would be called lost or exited.
  assert.ok(LOOK_AGAIN_MS.reduce((a, b) => a + b) < ESCALATE_GRACE_MS);
});

test("after a restart the report already kept isn't passed on again; a new one is, and the same one said again", () => {
  const kept = { outcome: 'done', summary: 'fixed it', at: 50_000 };
  const read = (text, at, key) => newsIn({ text, at }, key, kept).report?.summary ?? null;
  assert.equal(read('DONE done: fixed it', 49), null);
  assert.equal(read('DONE done: fixed CI too', 49), 'fixed CI too');
  assert.equal(read('DONE done: fixed it', 60), 'fixed it');
  const { key } = newsIn({ text: 'DONE done: fixed it', at: 49 }, undefined, undefined);
  assert.equal(read('DONE done: fixed it', 49, key), null);
  assert.equal(read('DONE done: fixed it', 60, key), 'fixed it');
});
