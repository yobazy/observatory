import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupThreads, needsYouAcross, recentThreads, RECENT_MS } from '../src/nebula/projectThreads.ts';
import { agent, project, worktree } from './hubFixtures.mjs';

const HOUR = 60 * 60_000;
const NOW = 100 * 24 * HOUR;

/** A machine with garden (and its checkouts) and the threads given. */
function machine(hostId, agents, over = {}) {
  return {
    hostId,
    name: hostId,
    world: {
      projects: { g: project('g', 'garden'), n: project('n', 'notes') },
      worktrees: { wg: worktree('wg', 'g'), wf: worktree('wf', 'g', 'fix-login'), wn: worktree('wn', 'n') },
      agents: Object.fromEntries(agents.map((a) => [a.id, a])),
    },
    ...over,
  };
}

const prompted = (at) => ({ recent_prompts: [{ text: 'go', submitted_at: at }] });
const keys = (rows) => rows.map((r) => r.key);

describe("a project's threads across machines", () => {
  it('lists both machines\' threads in one order, an agent-1 on each kept apart', () => {
    const pc = machine('pc', [agent('agent-1', 'wg', prompted(NOW - 3 * HOUR)), agent('agent-2', 'wf', prompted(NOW - HOUR))]);
    const mac = machine('mac', [agent('agent-1', 'wg', prompted(NOW - 2 * HOUR)), agent('agent-9', 'wn', prompted(NOW))]);
    const rows = groupThreads([{ hostId: 'pc', projectId: 'g' }, { hostId: 'mac', projectId: 'g' }], [pc, mac]);
    assert.deepEqual(keys(rows), ['pc/agent-2', 'mac/agent-1', 'pc/agent-1']);
    assert.deepEqual(rows.map((r) => [r.hostName, r.worktree.branch, r.project.name]), [
      ['pc', 'fix-login', 'garden'],
      ['mac', 'main', 'garden'],
      ['pc', 'main', 'garden'],
    ]);
  });

  it("a priority set on one machine moves only that machine's thread", () => {
    const pc = machine('pc', [agent('agent-1', 'wg', prompted(NOW - 3 * HOUR))], { taskPriorities: { 'agent-1': 'urgent' } });
    const mac = machine('mac', [agent('agent-1', 'wg', prompted(NOW - HOUR)), agent('agent-2', 'wg', prompted(NOW - 2 * HOUR))], {
      taskPriorities: { 'agent-2': 'low' },
    });
    const at = [{ hostId: 'pc', projectId: 'g' }, { hostId: 'mac', projectId: 'g' }];
    assert.deepEqual(keys(groupThreads(at, [pc, mac])), ['pc/agent-1', 'mac/agent-1', 'mac/agent-2']);
  });

  it('ties keep the machines\' order, then the daemon\'s, and archived threads stay out', () => {
    const same = prompted(NOW - HOUR);
    const pc = machine('pc', [agent('agent-2', 'wg', { ...same, sort_order: 1 }), agent('agent-1', 'wg', { ...same, sort_order: 0 })]);
    const mac = machine('mac', [agent('agent-1', 'wg', same), agent('agent-3', 'wg', { ...same, archived: true })]);
    const at = [{ hostId: 'mac', projectId: 'g' }, { hostId: 'pc', projectId: 'g' }];
    assert.deepEqual(keys(groupThreads(at, [pc, mac])), ['pc/agent-1', 'pc/agent-2', 'mac/agent-1']);
    assert.deepEqual(keys(groupThreads(at, [mac, pc])), ['mac/agent-1', 'pc/agent-1', 'pc/agent-2']);
  });

  it("only the group's own projects on each machine", () => {
    const pc = machine('pc', [agent('agent-1', 'wg'), agent('agent-2', 'wn')]);
    const mac = machine('mac', [agent('agent-1', 'wn')]);
    assert.deepEqual(keys(groupThreads([{ hostId: 'pc', projectId: 'g' }], [pc, mac])), ['pc/agent-1']);
  });
});

describe('Home across machines', () => {
  it('what needs you on every machine, priority first, then the newest wait', () => {
    const wait = (at) => ({ status: 'needs_feedback', status_changed_at: at });
    const pc = machine('pc', [agent('agent-1', 'wg', wait(NOW - HOUR)), agent('agent-2', 'wg', wait(NOW - 3 * HOUR))], {
      taskPriorities: { 'agent-2': 'high' },
    });
    const mac = machine('mac', [agent('agent-1', 'wg', wait(NOW)), agent('agent-4', 'wg', { status: 'running' })]);
    assert.deepEqual(keys(needsYouAcross([pc, mac])), ['pc/agent-2', 'mac/agent-1', 'pc/agent-1']);
  });

  it('Recent: working or waiting, or active in the last day, newest first', () => {
    const pc = machine('pc', [
      agent('agent-1', 'wg', { status: 'finished', status_changed_at: NOW - 2 * HOUR }),
      agent('agent-2', 'wg', { status: 'finished', status_changed_at: NOW - RECENT_MS - 1 }),
      agent('agent-3', 'wg', { status: 'running', status_changed_at: NOW - 30 * 24 * HOUR }),
      agent('agent-4', 'wg', { status: 'finished', status_changed_at: NOW - 40 * HOUR, ...prompted(NOW - 5 * HOUR) }),
      agent('agent-5', 'wg', { status: 'finished', status_changed_at: NOW, archived: true }),
    ]);
    const mac = machine('mac', [agent('agent-1', 'wg', { status: 'needs_feedback', status_changed_at: NOW - 10 * 24 * HOUR })]);
    assert.deepEqual(keys(recentThreads([pc, mac], NOW)), ['pc/agent-1', 'pc/agent-4', 'mac/agent-1', 'pc/agent-3']);
  });

  it('Recent stops at its limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => agent(`agent-${i}`, 'wg', { status: 'running', status_changed_at: NOW - i }));
    const rows = recentThreads([machine('pc', many)], NOW);
    assert.equal(rows.length, 30);
    assert.equal(rows[0].key, 'pc/agent-0');
  });
});
