import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { commandRefs, replyThreads, turnCommands } from '../src/nebula/threadMentions.ts';
import { agent, project, worktree } from './hubFixtures.mjs';

const ULID = '01MA142KB6Y005HEKBBZYZ4GC5';

function world(agents, trees = {}) {
  return {
    projects: { o: project('o', 'observatory'), g: project('g', 'garden'), a: project('a', 'Assistant') },
    worktrees: { om: worktree('om', 'o'), wf: worktree('wf', 'o', 'fix-login'), wr: worktree('wr', 'o', 'fix-login-redirect'), wa: worktree('wa', 'a'), ...trees },
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
  };
}

const pc = (agents, trees) => ({ hostId: 'pc', name: 'pc', world: world(agents, trees) });
const said = (text, steps = []) => [
  { n: 0, kind: 'you', text: 'hi', steps: [] },
  ...(steps.length ? [{ n: 1, kind: 'steps', text: '', steps: steps.map((target) => ({ tool: 'Bash', target })) }] : []),
  { n: 2, kind: 'claude', text, steps: [] },
];
const ids = (found) => found.map((f) => f.agentId);
const AS = { here: 'pc', skip: ['me'] };

describe('the threads a reply names', () => {
  it('a branch, a title and an id each open their thread, in the order said', () => {
    const m = pc([
      agent('a1', 'wf', { name: 'Fix Login Bounce' }),
      agent(ULID, 'om', { name: 'Duet Study For Observatory', status: 'needs_feedback' }),
      agent('a3', 'wr', { name: 'agent-3' }),
    ]);
    const found = replyThreads(said(`Duet Study For Observatory needs you; fix-login is done, and ${ULID} too. agent-3 is next.`), 2, [m], AS);
    assert.deepEqual(ids(found), [ULID, 'a1', 'a3']);
    assert.deepEqual(found[0], { hostId: 'pc', agentId: ULID, title: 'Duet Study For Observatory', project: 'observatory', status: 'needs_feedback', machine: null });
  });

  it('a name that fits no thread, or only part of a word, is left as text', () => {
    const m = pc([agent('a1', 'wf', { name: 'Fix Login Bounce' })]);
    // "refix-login" and "fix-login.ts" aren't the branch; "fix-login." ends a sentence and is.
    assert.deepEqual(ids(replyThreads(said('See refix-login and src/fix-login.ts and fix-login-flow.'), 2, [m], AS)), []);
    assert.deepEqual(ids(replyThreads(said('Started fix-login.'), 2, [m], AS)), ['a1']);
  });

  it('an everyday word is no name: one-word titles and branches stay text', () => {
    const m = pc([agent('a1', 'wf', { name: 'Polish' }), agent('a2', 'om', { name: 'Readme' })], { wp: worktree('wp', 'o', 'cleanup') });
    m.world.agents.a3 = agent('a3', 'wp', { name: 'Tidy' });
    assert.deepEqual(ids(replyThreads(said('Polish the readme, then cleanup.'), 2, [m], AS)), []);
  });

  it('a title counts only as it is written; an id or a branch in any case', () => {
    const m = pc([agent('a1', 'wf', { name: 'Weekly Invoice Job' })]);
    assert.deepEqual(ids(replyThreads(said('Make the weekly invoice job retry.'), 2, [m], AS)), []);
    assert.deepEqual(ids(replyThreads(said('Weekly Invoice Job is retrying.'), 2, [m], AS)), ['a1']);
    assert.deepEqual(ids(replyThreads(said('FIX-LOGIN is retrying.'), 2, [m], AS)), ['a1']);
  });

  it('the longer name wins where two overlap', () => {
    const m = pc([agent('a1', 'wf'), agent('a2', 'wr')]);
    assert.deepEqual(ids(replyThreads(said('Merged fix-login-redirect.'), 2, [m], AS)), ['a2']);
  });

  it('a name two threads share is no chip, unless the same line names its project', () => {
    const m = pc([agent('a1', 'wf'), agent('a2', 'gf')], { gf: worktree('gf', 'g', 'fix-login') });
    assert.deepEqual(ids(replyThreads(said('fix-login is stuck.'), 2, [m], AS)), []);
    assert.deepEqual(ids(replyThreads(said('fix-login in garden is stuck.'), 2, [m], AS)), ['a2']);
    // Two threads in one checkout share its branch the same way.
    m.world.agents.a3 = agent('a3', 'wf');
    assert.deepEqual(ids(replyThreads(said('fix-login in observatory is stuck.'), 2, [m], AS)), []);
  });

  it("a lead's own project settles a branch two projects share", () => {
    const m = pc([agent('a1', 'wf'), agent('a2', 'gf')], { gf: worktree('gf', 'g', 'fix-login') });
    assert.deepEqual(ids(replyThreads(said('fix-login is stuck.'), 2, [m], { ...AS, projectId: 'g' })), ['a2']);
  });

  it('the same title on two machines is no chip', () => {
    const mac = { hostId: 'mac', name: 'Mac', world: world([agent('m1', 'wf', { name: 'Fix Login Bounce' })]) };
    const m = pc([agent('a1', 'wf', { name: 'Fix Login Bounce' })]);
    assert.deepEqual(ids(replyThreads(said('Fix Login Bounce finished.'), 2, [m, mac], AS)), []);
    // One only the other machine has says which machine.
    mac.world.agents.m2 = agent('m2', 'om', { name: 'Mac Only Study' });
    assert.deepEqual(replyThreads(said('Mac Only Study finished.'), 2, [m, mac], AS).map((f) => [f.agentId, f.machine]), [['m2', 'Mac']]);
  });

  it('threads its commands acted on show, though a name alone fits two', () => {
    const mac = { hostId: 'mac', name: 'Mac', world: world([agent('m1', 'om', { name: 'agent-1' })]) };
    const m = pc([agent('a1', 'om', { name: 'agent-1' }), agent('a2', 'wr', { status_changed_at: 5 })]);
    const steps = ['nebula orchestrator send agent-1 "carry on"', "nebula orchestrator spawn --project observatory --worktree fix-login-redirect 'fix it'"];
    assert.deepEqual(ids(replyThreads(said('Told agent-1 to carry on.'), 2, [m, mac], AS)), []);
    assert.deepEqual(ids(replyThreads(said('Told agent-1 to carry on.', steps), 2, [m, mac], AS)), ['a1', 'a2']);
  });

  it("a lead's NUDGE line, hidden from the chat, names its thread by id", () => {
    const m = pc([agent('01MA0000000000000000000001', 'wf', { name: 'Fix Login Bounce' }), agent(ULID, 'gf', { name: 'Fix Login Bounce' })], { gf: worktree('gf', 'g', 'fix-login') });
    assert.deepEqual(ids(replyThreads(said('Fix Login Bounce stalled, nudging it.'), 2, [m], AS)), []);
    assert.deepEqual(ids(replyThreads(said(`Fix Login Bounce stalled, nudging it.\nNUDGE ${ULID}: carry on`), 2, [m], AS)), [ULID]);
  });

  it('skips the chat itself, archived threads, ones already shown, and code blocks', () => {
    const m = pc([agent('me', 'wa', { name: 'Fix Login Bounce' }), agent('a1', 'wf', { archived: true }), agent('a2', 'wr')]);
    assert.deepEqual(ids(replyThreads(said('Fix Login Bounce: fix-login and fix-login-redirect.'), 2, [m], AS)), ['a2']);
    assert.deepEqual(ids(replyThreads(said('fix-login-redirect'), 2, [m], { ...AS, shown: ['a2'] })), []);
    assert.deepEqual(ids(replyThreads(said('```\ngit checkout fix-login-redirect\n```'), 2, [m], AS)), []);
  });
});

describe('what its commands name', () => {
  it('reads spawn, send and review, quoted or with =, and nothing else', () => {
    assert.deepEqual(
      commandRefs([
        'nebula orchestrator spawn --project "my app" --worktree=fix-a "brief"',
        "cd x && nebula orchestrator send 'Fix Login' 'go on'",
        'nebula orchestrator review agent-2 --tab diff',
        'nebula orchestrator read agent-9',
        'nebula orchestrator list --json',
      ]),
      { threads: ['Fix Login', 'agent-2'], spawned: [{ project: 'my app', branch: 'fix-a' }] },
    );
  });

  it("are the turn's own: since what you last said, up to the reply", () => {
    const entries = [
      { n: 0, kind: 'steps', text: '', steps: [{ tool: 'Bash', target: 'old' }] },
      { n: 1, kind: 'you', text: 'go', steps: [] },
      { n: 2, kind: 'steps', text: '', steps: [{ tool: 'Bash', target: 'a' }, { tool: 'Read', target: 'f' }] },
      { n: 3, kind: 'claude', text: 'on it', steps: [] },
      { n: 4, kind: 'steps', text: '', steps: [{ tool: 'Bash', target: 'b' }] },
      { n: 5, kind: 'claude', text: 'done', steps: [] },
    ];
    assert.deepEqual(turnCommands(entries, 5), ['a', 'b']);
    assert.deepEqual(turnCommands(entries, 3), ['a']);
  });
});
