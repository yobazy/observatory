import test from 'node:test';
import assert from 'node:assert/strict';

const { mailLine, needsLook, NO_TEAM, roster, rosterLine, sameTeam } = await import('../src/nebula/team.ts');

const T = 1_800_000_000_000;
const label = (kind) => ({ claude: 'Claude', codex: 'Codex' })[kind] ?? kind;
const agent = (id, kind, status, extra = {}) => ({ id, name: `Thread ${id}`, kind, status, ...extra });
const link = (worker, starter, extra = {}) => ({ worker, starter, depth: 1, at: T, doneAt: null, stoppedAt: null, ...extra });
let n = 0;
const msg = (from, to, kind, body, extra = {}) => ({ id: ++n, from, to, kind, body, replyTo: null, at: T + n, readAt: null, ...extra });

const AGENTS = {
  ann: agent('ann', 'claude', 'finished'),
  cod: agent('cod', 'codex', 'running'),
  pip: agent('pip', 'claude', 'finished'),
  ray: agent('ray', 'codex', 'finished'),
};

test('a thread that works alone has no roster and no line', () => {
  assert.deepEqual(roster(NO_TEAM, 'ann', AGENTS, label), []);
  assert.equal(rosterLine([]), '');
});

test('one teammate reads as its name, its agent and how it stands', () => {
  const team = { members: ['cod'], links: [link('cod', 'ann')], messages: [msg('ann', 'cod', 'task', 'review\nthe   diff')] };
  const mates = roster(team, 'ann', AGENTS, label);
  assert.equal(mates.length, 1);
  assert.deepEqual(
    { ...mates[0], lastAt: null },
    { id: 'cod', name: 'Thread cod', agent: 'Codex', tie: 'started', state: 'working', word: 'Working', last: 'Task: review the diff', lastAt: null, canStop: true },
  );
  assert.equal(rosterLine(mates), 'Working with Thread cod (Codex) · Working');
  assert.equal(needsLook(mates), false);
});

test('done, stopped and waiting come from the links and the mail, not the status', () => {
  const q = msg('pip', 'ann', 'question', 'tabs or spaces?');
  const team = {
    members: ['cod', 'pip', 'ray'],
    links: [link('cod', 'ann', { doneAt: T }), link('pip', 'ann'), link('ray', 'ann', { stoppedAt: T })],
    messages: [q, msg('cod', 'ann', 'done', 'shipped'), msg('ray', 'ann', 'notice', 'It stopped without saying it was done. See where it got to: nebula read ray --lines 60\nSend it on with: obs team send ray "<what next>"')],
  };
  const mates = roster(team, 'ann', { ...AGENTS, cod: agent('cod', 'codex', 'running') }, label);
  // The one held up first, the one done last.
  assert.deepEqual(
    mates.map((m) => [m.id, m.state, m.last, m.canStop]),
    [
      ['ray', 'stopped', 'Observatory: It stopped without saying it was done.', false],
      ['pip', 'asked', 'Asked: tabs or spaces?', false],
      ['cod', 'done', 'Done: shipped', false],
    ],
  );
  assert.equal(rosterLine(mates), 'Working with 3 agents · 1 stopped · 1 waiting · 1 done');
  assert.equal(needsLook(mates), true);
  // Answered by the thread it was put to, it waits no longer.
  const answered = { ...team, messages: [...team.messages, msg('ann', 'pip', 'reply', 'tabs', { replyTo: q.id })] };
  const pip = roster(answered, 'ann', AGENTS, label).find((m) => m.id === 'pip');
  assert.deepEqual([pip.state, pip.last], ['idle', 'Was told: tabs']);
});

test("a teammate whose CLI asks the user something needs you, and one archived or unknown is gone", () => {
  const team = { members: ['cod', 'pip', 'zed'], links: [link('cod', 'ann'), link('pip', 'ann'), link('zed', 'ann')], messages: [] };
  const agents = { ...AGENTS, cod: agent('cod', 'codex', 'needs_feedback'), pip: agent('pip', 'claude', 'running', { archived: true }) };
  const mates = roster(team, 'ann', agents, label);
  assert.deepEqual(
    mates.map((m) => [m.id, m.state, m.name, m.agent, m.canStop]),
    [
      ['cod', 'needs-you', 'Thread cod', 'Codex', true],
      ['zed', 'gone', "A thread that's gone", '', false],
      ['pip', 'gone', 'Thread pip', 'Claude', false],
    ],
  );
});

test('seen from a teammate, its starter and the others under it are told apart', () => {
  const team = { members: ['ann', 'pip', 'ray'], links: [link('cod', 'ann'), link('pip', 'cod', { depth: 2 }), link('ray', 'ann')], messages: [msg('ray', 'cod', 'message', 'hi')] };
  const ties = Object.fromEntries(roster(team, 'cod', AGENTS, label).map((m) => [m.id, m.tie]));
  assert.deepEqual(ties, { ann: 'starter', pip: 'started', ray: 'under' });
  const peers = { members: ['ray'], links: [], messages: [msg('ray', 'cod', 'message', 'hi')] };
  assert.equal(roster(peers, 'cod', AGENTS, label)[0].tie, 'peer');
});

test('a read that brought nothing new is the same team', () => {
  const team = { members: ['cod'], links: [link('cod', 'ann')], messages: [msg('ann', 'cod', 'task', 'x')] };
  assert.equal(sameTeam(team, structuredClone(team)), true);
  assert.equal(sameTeam(team, { ...team, links: [link('cod', 'ann', { doneAt: T })] }), false);
});

test("the line Observatory types for mail is told apart from what you typed", () => {
  assert.equal(
    mailLine('You have a message from the agents you work with. Read with: ~/.config/observatory/bin/observatory team check'),
    'Observatory told it there is a message from the agents it works with',
  );
  assert.equal(mailLine('You have 3 messages from the agents you work with. Read with: obs team check\n'), 'Observatory told it there are 3 messages from the agents it works with');
  // Yours, even when it quotes the line.
  assert.equal(mailLine('why did it say "You have a message from the agents you work with. Read with: obs team check"?'), null);
  assert.equal(mailLine('You have a message'), null);
});
