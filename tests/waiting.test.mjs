import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUT_AWAY_MAX,
  STALE_MS,
  canAnswer,
  decisionsAcross,
  putAwayKeys,
  readPutAway,
  toRead,
  waitingFrom,
  withPutAway,
  withoutPutAway,
} from '../src/nebula/waiting.ts';
import { agent, project, worktree } from './hubFixtures.mjs';

const HOUR = 60 * 60_000;
const NOW = 100 * 24 * HOUR;

function machine(hostId, agents) {
  return {
    hostId,
    name: hostId,
    world: {
      projects: { g: project('g', 'garden') },
      worktrees: { wg: worktree('wg', 'g') },
      agents: Object.fromEntries(agents.map((a) => [a.id, a])),
    },
  };
}

const ASKS = '**Picked the cache.**\n\n**Needs you**\n1. Ship it?  A today · B Monday\n2. Name?  A Nova · B Atlas\n\n🟠 Keep open: waiting on you';
const DONE = '**Shipped.**\n\n**Needs you**\nNothing.\n\n✅ Safe to close';
const you = (n, text) => ({ n, kind: 'you', text });
const claude = (n, text) => ({ n, kind: 'claude', text });
const finished = (at) => ({ status: 'finished', status_changed_at: at });
const prompt = (at) => ({ status: 'needs_feedback', status_changed_at: at });
const ids = (list) => list.map((d) => d.id);

/** What each thread's transcript gave, by threadKey, as the apps read them. */
function read(rows) {
  return new Map(rows.map(([key, a, entries]) => [key, waitingFrom(a, entries)]));
}

describe('what waits on you, from a thread\'s transcript', () => {
  it('a reply whose card asks you, a prompt with what it said before it, and nothing once you answered or it closed', () => {
    const a = agent('agent-1', 'wg');
    const w = waitingFrom(a, [you(1, 'cache it'), claude(2, ASKS)]);
    assert.equal(w.n, 2);
    assert.equal(w.prompt, false);
    assert.equal(w.asked, 'cache it');
    assert.deepEqual(w.card.asks.map((x) => x.text), ['Ship it?', 'Name?']);
    assert.equal(waitingFrom(a, [claude(2, ASKS), you(3, '1 A, 2 B')]), null);
    assert.equal(waitingFrom(a, [claude(2, DONE)]), null);

    const p = waitingFrom(agent('agent-2', 'wg', prompt(NOW)), [you(1, 'deploy it'), claude(2, 'Running the deploy now.')]);
    assert.deepEqual([p.prompt, p.asked, p.said, p.card], [true, 'deploy it', 'Running the deploy now.', null]);
  });

  it('takes a finished thread for 14 days, a prompt always, not one queued, working, archived or never started', () => {
    assert.equal(canAnswer(agent('a', 'wg', finished(NOW - STALE_MS + 1)), false, NOW), true);
    assert.equal(canAnswer(agent('a', 'wg', finished(NOW - STALE_MS)), false, NOW), false);
    assert.equal(canAnswer(agent('a', 'wg', finished(NOW)), true, NOW), false);
    assert.equal(canAnswer(agent('a', 'wg', prompt(NOW - 30 * STALE_MS)), true, NOW), true);
    assert.equal(canAnswer(agent('a', 'wg', { status: 'running' }), false, NOW), false);
    assert.equal(canAnswer(agent('a', 'wg', { ...finished(NOW), archived: true }), false, NOW), false);
    assert.equal(canAnswer(agent('a', 'wg', { ...finished(NOW), session_id: null }), false, NOW), false);
  });
});

describe('Decisions across machines', () => {
  const pcAsks = agent('agent-1', 'wg', finished(NOW - 3 * HOUR));
  const pcPrompt = agent('agent-2', 'wg', prompt(NOW - 5 * HOUR));
  const pcDone = agent('agent-3', 'wg', finished(NOW - HOUR));
  const macAsks = agent('agent-1', 'wg', finished(NOW - 2 * HOUR));
  const macPrompt = agent('agent-4', 'wg', prompt(NOW - 4 * HOUR));
  const macLead = agent('agent-9', 'wg', finished(NOW));
  const pc = machine('pc', [pcAsks, pcPrompt, pcDone, agent('agent-5', 'wg', { ...finished(NOW), archived: true }), agent('agent-6', 'wg', { status: 'running' })]);
  const mac = machine('mac', [macAsks, macPrompt, macLead]);
  const found = read([
    ['pc/agent-1', pcAsks, [claude(1, ASKS)]],
    ['pc/agent-3', pcDone, [claude(1, DONE)]],
    ['mac/agent-1', macAsks, [claude(4, ASKS)]],
    ['mac/agent-9', macLead, [claude(1, ASKS)]],
  ]);
  const hide = new Set(['mac/agent-9']);

  it('reads only the threads that can take an answer, leads left out', () => {
    assert.deepEqual(toRead([pc, mac], NOW, hide).map((r) => r.key), ['pc/agent-1', 'pc/agent-2', 'pc/agent-3', 'mac/agent-1', 'mac/agent-4']);
  });

  it("lists every machine's in the desktop's order: prompts first, then the newest, the two agent-1s kept apart", () => {
    const list = decisionsAcross([pc, mac], found, new Set(), NOW, hide);
    assert.deepEqual(ids(list), ['mac/agent-4:p' + (NOW - 4 * HOUR), 'pc/agent-2:p' + (NOW - 5 * HOUR), 'mac/agent-1:4', 'pc/agent-1:1']);
    assert.deepEqual(list.map((d) => [d.hostName, d.project.name, d.w.prompt]), [
      ['mac', 'garden', true],
      ['pc', 'garden', true],
      ['mac', 'garden', false],
      ['pc', 'garden', false],
    ]);
    // A prompt shows before its transcript is read; a reply only once it is.
    assert.deepEqual(ids(decisionsAcross([pc, mac], new Map(), new Set(), NOW, hide)), ['mac/agent-4:p' + (NOW - 4 * HOUR), 'pc/agent-2:p' + (NOW - 5 * HOUR)]);
  });

  it('a tie keeps the machines\' order', () => {
    const a = agent('agent-1', 'wg', finished(NOW));
    const both = read([['pc/agent-1', a, [claude(1, ASKS)]], ['mac/agent-1', a, [claude(1, ASKS)]]]);
    const one = machine('pc', [a]);
    const two = machine('mac', [a]);
    assert.deepEqual(ids(decisionsAcross([two, one], both, new Set(), NOW)), ['mac/agent-1:1', 'pc/agent-1:1']);
  });

  it('what you put away stays away, on its own machine only, and the open count (the tab badge) drops with it', () => {
    const all = decisionsAcross([pc, mac], found, new Set(), NOW, hide);
    assert.equal(all.length, 4);
    const card = all.find((d) => d.key === 'pc/agent-1');
    const away = new Set(putAwayKeys(card.key, card.w));
    assert.deepEqual([...away], ['pc/agent-1:1']);
    const prompted = all.find((d) => d.key === 'mac/agent-4');
    putAwayKeys(prompted.key, prompted.w).forEach((k) => away.add(k));
    const left = decisionsAcross([pc, mac], found, away, NOW, hide);
    assert.deepEqual(ids(left), ['pc/agent-2:p' + (NOW - 5 * HOUR), 'mac/agent-1:4']);
    assert.equal(left.length, 2);
  });

  it('a put-away thread comes back when it asks something new: a new reply, or a new prompt', () => {
    const away = new Set(['pc/agent-1:1', `pc/agent-2:p${NOW - 5 * HOUR}`]);
    const later = agent('agent-1', 'wg', finished(NOW - HOUR));
    const again = agent('agent-2', 'wg', prompt(NOW - 10));
    const pc2 = machine('pc', [later, again]);
    const list = decisionsAcross([pc2], read([['pc/agent-1', later, [claude(1, ASKS), you(2, 'more'), claude(3, ASKS)]]]), away, NOW);
    assert.deepEqual(ids(list), [`pc/agent-2:p${NOW - 10}`, 'pc/agent-1:3']);
  });

  it('putting away a reply also puts away the earlier decisions it carried', () => {
    const open = '**Next.**\n\n**Needs you**\n1. Port?  A 80 · B 443\n\n🟠 Keep open: waiting on you';
    const entries = [claude(1, ASKS), you(2, 'later'), claude(3, open)];
    const a = agent('agent-1', 'wg');
    const w = waitingFrom(a, entries);
    assert.deepEqual(w.earlier.map((d) => d.entry), [1]);
    const keys = putAwayKeys('pc/agent-1', w);
    assert.deepEqual(keys, ['pc/agent-1:3', 'pc/agent-1:1']);
    // The earlier one alone put away (as the desktop does): the latest still asks.
    assert.deepEqual(withoutPutAway(w, new Set(['pc/agent-1:1']), 'pc/agent-1').earlier, []);
    assert.equal(withoutPutAway(w, new Set(keys), 'pc/agent-1'), null);
  });
});

describe('the put-away list as stored', () => {
  it('reads back what was written, keeps what it had, and is empty when unreadable', () => {
    const kept = withPutAway(readPutAway('["pc/agent-1:4"]'), ['mac/agent-1:2', 'pc/agent-1:4']);
    assert.deepEqual(kept, ['pc/agent-1:4', 'mac/agent-1:2']);
    assert.deepEqual([...readPutAway(JSON.stringify(kept))], kept);
    assert.deepEqual([...readPutAway('{nope')], []);
    assert.deepEqual([...readPutAway('{"a":1}')], []);
    assert.deepEqual([...readPutAway('["a", 3]')], ['a']);
    assert.deepEqual([...readPutAway(null)], []);
  });

  it('drops the oldest past the cap', () => {
    const many = Array.from({ length: PUT_AWAY_MAX }, (_, i) => `pc/agent-${i}:1`);
    const kept = withPutAway(many, ['mac/agent-1:9']);
    assert.equal(kept.length, PUT_AWAY_MAX);
    assert.equal(kept[0], 'pc/agent-1:1');
    assert.equal(kept[kept.length - 1], 'mac/agent-1:9');
  });
});

describe('a review that finished for another agent (S188)', () => {
  it('is not a decision of yours, unless it stopped on a prompt', () => {
    const asked = (text) => [{ text, submitted_at: 1 }];
    const world = (status) => ({
      projects: { p: project('p', 'shop') },
      worktrees: { w: { ...worktree('w', 'p'), is_main: false } },
      agents: {
        b: agent('b', 'w', { status: 'finished', status_changed_at: 1000, recent_prompts: asked('Fix the cart') }),
        r: agent('r', 'w', { status, status_changed_at: 1000, recent_prompts: asked('Review PR #12 as a fresh reviewer') }),
      },
    });
    const read = (status) => toRead([{ hostId: 'pc', name: 'pc', world: world(status) }], 2000).map((r) => r.agent.id);
    assert.deepEqual(read('finished'), ['b']);
    assert.deepEqual(read('needs_feedback'), ['b', 'r']);
  });
});
