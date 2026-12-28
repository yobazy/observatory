import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { byState, firstLine, readySplit, readyWords, tasksAcross, upNext } from '../src/nebula/taskStates.ts';
import { decisionsAcross, waitingFrom } from '../src/nebula/waiting.ts';
import { threadKey } from '../src/nebula/projectThreads.ts';
import { agent, project, worktree } from './hubFixtures.mjs';

const HOUR = 60 * 60_000;
const NOW = 100 * 24 * HOUR;

const ASKS = '**Picked the cache.**\n\n**Needs you**\n1. Ship it?  A today · B Monday\n\n🟠 Keep open: waiting on you';
const DONE = '**Shipped.**\n\n**Needs you**\nNothing.\n\n✅ Safe to close';

function machine(hostId, agents, more = {}) {
  return {
    hostId,
    name: hostId,
    world: {
      projects: { g: project('g', 'garden'), a: { id: 'a', name: 'assistant', repo_path: '/home/me/.local/share/observatory/assistant', sort_order: 1 } },
      worktrees: { wg: worktree('wg', 'g'), wa: worktree('wa', 'a') },
      agents: Object.fromEntries(agents.map((a) => [a.id, a])),
    },
    ...more,
  };
}

/** Decisions' list as the apps build it: each answerable thread's transcript read. */
function decisionsOf(machines, transcripts, hide) {
  const found = new Map();
  for (const m of machines)
    for (const a of Object.values(m.world.agents)) {
      const entries = transcripts[threadKey(m.hostId, a.id)];
      if (entries) found.set(threadKey(m.hostId, a.id), waitingFrom(a, entries));
    }
  return decisionsAcross(machines, found, new Set(), NOW, hide);
}

const said = (text) => [{ n: 1, kind: 'you', text: 'go' }, { n: 2, kind: 'claude', text }];
const at = (h) => NOW - h * HOUR;
const where = (tasks) => Object.fromEntries(tasks.map((t) => [t.key, `${t.state}:${t.why}`]));

describe('every thread as a task, by where it stands', () => {
  it('puts each status in its state, the unread one Ready and the one at a limit Stopped, and leaves out leads and the assistant', () => {
    const pc = machine('pc', [
      agent('run', 'wg', { status: 'running', status_changed_at: at(1) }),
      agent('new', 'wg', { status: 'fresh', status_changed_at: at(0.2) }),
      agent('untold', 'wg', { status: 'fresh', status_changed_at: at(24 * 8) }),
      agent('told', 'wg', { status: 'fresh', status_changed_at: at(2), recent_prompts: [{ text: 'fix the bug', at: at(2) }] }),
      agent('ask', 'wg', { status: 'finished', status_changed_at: at(2) }),
      agent('prompt', 'wg', { status: 'needs_feedback', status_changed_at: at(3) }),
      agent('unread', 'wg', { status: 'finished', unseen: true, status_changed_at: at(4) }),
      agent('read', 'wg', { status: 'finished', status_changed_at: at(5) }),
      agent('limit', 'wg', { status: 'finished', unseen: true, status_changed_at: at(6) }),
      agent('ended', 'wg', { status: 'terminated', status_changed_at: at(7) }),
      agent('cut', 'wg', { status: 'disconnected', status_changed_at: at(8) }),
      agent('today', 'wg', { archived: true, archived_at: at(5) }),
      agent('lastweek', 'wg', { archived: true, archived_at: at(24 * 7) }),
      agent('lead', 'wg', { status: 'needs_feedback' }),
      agent('helper', 'wa', { status: 'finished', unseen: true }),
    ]);
    const hide = new Set(['pc/lead']);
    const decisions = decisionsOf([pc], { 'pc/ask': said(ASKS), 'pc/unread': said(DONE), 'pc/read': said(DONE), 'pc/limit': said(DONE) }, hide);
    const tasks = tasksAcross({ machines: [pc], decisions: decisions.map((d) => d.key), limited: new Set(['pc/limit']), hide, now: NOW });
    assert.deepEqual(where(tasks), {
      'pc/run': 'working:working',
      'pc/new': 'working:starting',
      // Opened eight days ago and never told anything.
      'pc/untold': 'resolved:not started',
      'pc/told': 'working:starting',
      'pc/ask': 'ready:decide',
      'pc/prompt': 'ready:decide',
      'pc/unread': 'ready:unread',
      'pc/read': 'resolved:done',
      'pc/limit': 'stopped:limit',
      'pc/ended': 'stopped:ended',
      'pc/cut': 'stopped:cut off',
      'pc/today': 'resolved:archived',
    });
  });

  it('counts to decide in Ready for you exactly as Decisions lists, on each machine apart', () => {
    const mk = (hostId) =>
      machine(hostId, [
        agent('agent-1', 'wg', { status: 'finished', status_changed_at: at(1) }),
        agent('agent-2', 'wg', { status: 'needs_feedback', status_changed_at: at(2) }),
        agent('agent-3', 'wg', { status: 'finished', unseen: true, status_changed_at: at(3) }),
        // Waiting on a prompt with no session: the phone can't answer it, so Decisions doesn't list it.
        agent('agent-4', 'wg', { status: 'needs_feedback', session_id: null, status_changed_at: at(4) }),
      ]);
    const machines = [mk('pc'), mk('mac')];
    const decisions = decisionsOf(machines, { 'pc/agent-1': said(ASKS), 'mac/agent-1': said(DONE), 'pc/agent-3': said(DONE), 'mac/agent-3': said(ASKS) });
    const tasks = tasksAcross({ machines, decisions: decisions.map((d) => d.key), now: NOW });
    const { ready } = byState(tasks);
    // pc's card that asks, mac's, and the prompt on each.
    assert.equal(decisions.length, 4);
    assert.deepEqual(readySplit(ready), { answer: 6, read: 1 });
    assert.equal(readyWords(ready), '6 to answer · 1 to read');
    assert.equal(readyWords(ready.filter((t) => t.why === 'unread')), '1 to read');
    // The same threads, in Decisions' order, then the prompts it can't list (the machines' order breaking the tie), then what's unread.
    assert.deepEqual(
      ready.map((t) => t.key),
      [...decisions.map((d) => d.key), 'pc/agent-4', 'mac/agent-4', 'pc/agent-3'],
    );
    assert.deepEqual(ready.map((t) => t.why), ['decide', 'decide', 'decide', 'decide', 'prompt', 'prompt', 'unread']);
  });

  it('orders each state newest first, the machines\' order breaking a tie', () => {
    const pc = machine('pc', [
      agent('old', 'wg', { status: 'running', status_changed_at: at(5) }),
      agent('new', 'wg', { status: 'running', status_changed_at: at(1) }),
    ]);
    const mac = machine('mac', [agent('there', 'wg', { status: 'running', status_changed_at: at(3) }), agent('tie', 'wg', { status: 'running', status_changed_at: at(5) })]);
    // mac listed first: its tie goes before pc's.
    const tasks = tasksAcross({ machines: [mac, pc], decisions: [], now: NOW });
    assert.deepEqual(byState(tasks).working.map((t) => t.key), ['pc/new', 'mac/there', 'mac/tie', 'pc/old']);
  });
});

describe('Up next: the best-scored ideas', () => {
  const idea = (id, score, more = {}) => ({ id, text: `Idea ${id}`, project: '/r/garden', createdAt: 1, rice: { reach: 1, impact: 1, confidence: 1, effort: 1 / score }, ...more });

  it('shows the top five open scored ideas across machines, with the project each is in on its machine', () => {
    const pc = machine('pc', [], {
      ideas: [idea('a', 1), idea('b', 4), idea('c', 0.5), idea('done', 99, { doneAt: 5 }), idea('started', 99, { startedAs: 'agent-9' }), { id: 'raw', text: 'Not scored', project: null, createdAt: 1 }],
    });
    const mac = machine('mac', [], { ideas: [idea('d', 2), idea('e', 0.25, { project: null }), idea('f', 3, { project: '/r/elsewhere' })] });
    const next = upNext([pc, mac], '2026-12-13');
    assert.deepEqual(next.map((n) => n.key), ['pc/b', 'mac/f', 'mac/d', 'pc/a', 'pc/c']);
    assert.deepEqual(next.map((n) => n.score.score), [4, 3, 2, 1, 0.5]);
    assert.equal(next[0].project?.id, 'g');
    assert.equal(next[1].project, null);
  });

  it('takes a project\'s Reach for its ideas, and a deadline gone by doubles the score', () => {
    const pc = machine('pc', [], {
      ideas: [idea('plain', 2, { rice: { impact: 1, confidence: 1, effort: 1 } }), idea('late', 1, { deadline: '2026-12-01' })],
      projectReach: { '/r/garden': 5 },
    });
    assert.deepEqual(upNext([pc], '2026-12-13').map((n) => [n.idea.id, n.score.score]), [['plain', 5], ['late', 2]]);
  });
});

describe('a row\'s line from a reply', () => {
  it('is the first line with words, its Markdown dropped, cut when long', () => {
    assert.equal(firstLine('\n**Shipped the fix.** Tests pass.\n\nMore'), 'Shipped the fix. Tests pass.');
    assert.equal(firstLine('---\n## Plan\n- step'), 'Plan');
    assert.equal(firstLine('See [the PR](https://x/1) and `make`'), 'See the PR and make');
    assert.equal(firstLine('x'.repeat(200), 20), `${'x'.repeat(19)}…`);
    assert.equal(firstLine('  \n '), null);
  });
});
