// The number on the iPhone app's icon as a machine's serve works it out with
// the app closed: the real bundle (scripts/build-leads.mjs), over the two
// lines each way that serve/icon/count.rs speaks.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildIcon } from '../scripts/build-leads.mjs';
import { agent, project, worktree } from './hubFixtures.mjs';

const HOUR = 60 * 60_000;
const NOW = 100 * 24 * HOUR;
const ASKS = '**Picked the cache.**\n\n**Needs you**\n1. Ship it?  A today · B Monday\n\n🟠 Keep open: waiting on you';
const DONE = '**Shipped.**\n\n**Needs you**\nNothing.\n\n✅ Safe to close';
const you = (n, text) => ({ n, kind: 'you', text });
const claude = (n, text) => ({ n, kind: 'claude', text });
const finished = (id, ago = HOUR, over = {}) => agent(id, 'wg', { status: 'finished', status_changed_at: NOW - ago, ...over });
const prompt = (id, ago = HOUR) => agent(id, 'wg', { status: 'needs_feedback', status_changed_at: NOW - ago });
const CARD = [you(1, 'cache it'), claude(2, ASKS)];

let dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icon-'));
  writeFileSync(join(dir, 'icon.mjs'), await buildIcon());
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** What the serve reads and shows for these threads. */
function count(agents, talk = {}, over = {}) {
  const world = { now: NOW, projects: [project('g', 'garden')], worktrees: [worktree('wg', 'g')], agents, roster: { leads: [] }, topLead: null, away: [], ...over };
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [join(dir, 'icon.mjs')], (e, out, err) => {
      if (e) return reject(new Error(err));
      const [reads, counted] = out.trim().split('\n').map((l) => JSON.parse(l));
      resolve({ read: reads.read.map((r) => r.id), last: reads.last, ...counted });
    });
    child.stdin.end(`${JSON.stringify(world)}\n${JSON.stringify(talk)}\n`);
  });
}

describe('the icon\'s number, with the app closed', () => {
  it('prompts only: each counts however long it waits, with nothing to read', async () => {
    assert.deepEqual(await count([prompt('a1'), prompt('a2', 9 * HOUR), agent('a3', 'wg', { status: 'running' })]), { read: [], last: 12, n: 2, until: null, given: [] });
  });

  it('cards only: what asks you now, not what closed, was answered, couldn\'t be read or is under Older', async () => {
    const got = await count(
      [finished('a1'), finished('a2', 2 * HOUR), finished('a3'), finished('a4'), finished('a5'), finished('a6', 3 * HOUR + 1)],
      { a1: CARD, a2: CARD, a3: [claude(2, DONE)], a4: [...CARD, you(3, '1 A')], a5: null },
    );
    assert.deepEqual(got.read, ['a1', 'a2', 'a3', 'a4', 'a5']);
    // The older of the two leaves an hour from now.
    assert.deepEqual([got.n, got.until], [2, NOW + HOUR + 1]);
  });

  it('both, a project\'s lead by its desk, without the top lead\'s chat or an archived thread', async () => {
    const agents = [prompt('a1'), finished('a2'), finished('l1'), prompt('l2'), { ...prompt('a9'), archived: true }];
    const leads = { roster: { leads: [{ id: 'l1', kind: 'lead', project: 'g', level: 3 }] }, topLead: { agentId: 'l2' } };
    const got = await count(agents, { a2: CARD }, leads);
    assert.deepEqual([got.read, got.n], [['a2', 'l1'], 2]);
    const desk = [claude(1, 'QUESTION Retries: Stop after three? | A Yes | B No')];
    assert.equal((await count(agents, { a2: CARD, l1: desk.map((e) => ({ ...e, at: (NOW - HOUR) / 1000 })) }, leads)).n, 3);
  });

  it('without what\'s put away: a card, a prompt, and an earlier reply\'s decision on its own', async () => {
    const agents = [finished('a1'), prompt('a2'), finished('a3')];
    const talk = { a1: CARD, a3: [...CARD, you(3, 'and the tests?'), claude(4, 'They pass.\n\n🟠 Keep open: the question above')] };
    assert.equal((await count(agents, talk)).n, 3);
    const p = `a2:p${NOW - HOUR}`;
    assert.equal((await count(agents, talk, { away: ['a1:2'] })).n, 2);
    assert.equal((await count(agents, talk, { away: ['a1:2', p] })).n, 1);
    assert.equal((await count(agents, talk, { away: ['a1:2', p, 'a3:2'] })).n, 0);
    // A new prompt on the same thread counts again.
    assert.equal((await count([prompt('a2', 5)], {}, { away: [p] })).n, 1);
  });

  it('answered on the Mac: its thread is at work again', async () => {
    const agents = [finished('a1'), prompt('a2')];
    assert.equal((await count(agents, { a1: CARD })).n, 2);
    assert.equal((await count([{ ...agents[0], status: 'running' }, agents[1]], {})).n, 1);
  });

  it('says whose news went to another agent, which a push isn\'t sent about (S194)', async () => {
    const lead = agent('lead', 'wg', { status: 'running', status_changed_at: NOW - 2 * HOUR });
    const dead = (ago) => finished('k3', ago, { status: 'terminated' });
    const origins = Object.fromEntries(['k1', 'k2', 'k3'].map((id) => [id, { by: 'lead', app: false, wrote: false }]));
    const agents = [lead, finished('k1'), finished('k2'), dead(HOUR / 2), finished('mine')];
    const talk = { k1: [claude(2, DONE)], k2: CARD, mine: CARD };
    const got = await count(agents, talk, { origins });
    // k2 asks you something; k3 is its lead's for half an hour more.
    assert.deepEqual([got.n, got.given, got.until], [2, ['k1', 'k3'], NOW + HOUR / 2]);
    assert.deepEqual((await count([...agents.slice(0, 3), dead(HOUR)], talk, { origins })).given, ['k1']);
    assert.deepEqual((await count([finished('k1')], talk, { origins })).given, []);
    // Your own thread's answer to another agent's question.
    const q = finished('q', HOUR, { recent_prompts: [{ text: '[question from session "Lead"] done?', submitted_at: NOW - 2 * HOUR }] });
    assert.deepEqual((await count([q], {}, { asked: { q: NOW - 2 * HOUR } })).given, ['q']);
    assert.deepEqual((await count([q])).given, []);
  });
});
