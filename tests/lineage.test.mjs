import test from 'node:test';
import assert from 'node:assert/strict';

function stubStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    clear: () => data.clear(),
  };
}
globalThis.localStorage = stubStorage();

const {
  allLineage,
  byAutomation,
  byLead,
  byTop,
  byYou,
  EMPTY_LINEAGE,
  fromBefore,
  lineageOf,
  lineageRecord,
  parseSpawnLine,
  reconcile,
  recordStart,
  reloadLineage,
  saveLineage,
  startedForYou,
  withStart,
} = await import('../src/nebula/lineage.ts');
const { launchTask, newTaskBatch } = await import('../src/nebula/batch.ts');
const { isLeadThread, leadIds } = await import('../src/nebula/lead.ts');

const fresh = () => {
  localStorage.clear();
  reloadLineage();
};

// ---- each start path ----

const world = () => ({
  projects: { shop: { id: 'shop', repo_path: '/code/shop' } },
  worktrees: { 'w-shop-main': { id: 'w-shop-main', project_id: 'shop', is_main: true } },
  agents: {},
  cards: {},
});

/** Stubbed actions.ts: createAgent records the start as the real one does
 *  (recordStart with the origin it's given), with made-up ids. */
function stubDeps() {
  let n = 0;
  const calls = [];
  return {
    calls,
    deps: {
      world,
      kind: 'claude',
      isIdle: () => true,
      queuedFor: () => 0,
      followUp: async () => {},
      enqueue: async () => {},
      unarchive: async () => {},
      createAgent: async (wt, prompt, kind, origin) => {
        const id = `new-${++n}`;
        calls.push([wt, origin]);
        recordStart(id, origin, 1000);
        return id;
      },
      createWorktree: async (_p, branch) => `wt-${branch}`,
      takenBranches: async () => new Set(),
      addProject: async () => 'x',
      adoptHome: () => {},
      progress: () => {},
    },
  };
}

async function launched(task) {
  const [t] = newTaskBatch(task, {}).tasks;
  const { deps } = stubDeps();
  const out = await launchTask(t, deps);
  assert.equal(out.state, 'launched');
  return lineageOf(out.agentId);
}

test("Given each start path, then the new agent's entry has the right startedBy and parent", async () => {
  fresh();
  // Start task (the New task box) and Dispatch: queued with no origin, so yours.
  assert.deepEqual(await launched({ text: 'Fix the cart', projectId: 'shop' }), { id: 'new-1', parent: null, startedBy: 'you', at: 1000, sure: true });
  // A lead's START, and its RELEASE (the same start(), leadRunner.ts): under the lead.
  assert.deepEqual(await launched({ text: 'Fix the cart', projectId: 'shop', branch: 'fix-cart', origin: byLead('lead1') }), {
    id: 'new-1',
    parent: 'lead1',
    startedBy: 'lead',
    by: 'lead1',
    at: 1000,
  });
  // The top lead's start: under the top lead.
  const top = await launched({ text: 'Sync the cart', projectId: 'shop', origin: byTop('top1') });
  assert.equal(top.startedBy, 'top');
  assert.equal(top.parent, 'top1');
  // A moment task (moments.ts), and an automation's fix (automationsLoad.ts),
  // through createAgent() straight.
  recordStart('m1', byYou(), 5);
  assert.deepEqual(lineageOf('m1'), { id: 'm1', parent: null, startedBy: 'you', at: 5, sure: true });
  recordStart('f1', byAutomation('nightly-backup'), 6);
  assert.deepEqual(lineageOf('f1'), { id: 'f1', parent: null, startedBy: 'automation', by: 'nightly-backup', at: 6 });
  // No origin at all: yours.
  recordStart('d1', undefined, 7);
  assert.equal(lineageOf('d1').startedBy, 'you');
  // Yours for sure, or your automation's; a lead's isn't, nor one only guessed at.
  assert.deepEqual(['m1', 'd1', 'f1', 'new-1'].map((id) => startedForYou(lineageOf(id))), [true, true, true, false]);
  assert.equal(startedForYou({ id: 'x', parent: null, startedBy: 'you', at: 1 }), false);
  // Kept across a reload, and readable all at once.
  reloadLineage();
  assert.deepEqual(Object.keys(allLineage()).sort(), ['d1', 'f1', 'm1', 'new-1']);
});

test('Given a start the app made after a refresh had guessed it, then the start wins', () => {
  const guessed = reconcile(EMPTY_LINEAGE, [{ id: 'a1', worktreeId: 'w1', projectId: 'p1' }], [], { now: 10_000, seenAt: () => 0 });
  assert.equal(guessed.entries.a1.startedBy, 'you');
  const after = withStart(guessed, 'a1', byLead('lead1'), 10_500);
  assert.equal(after.entries.a1.startedBy, 'lead');
  assert.equal(after.entries.a1.parent, 'lead1');
});

// ---- the spawn log ----

const T0 = Date.parse('2026-11-28T12:00:00Z');
const line = (time, agent, worktree = 'W', project = 'P', task = 'write the tests') => `${time} ${agent} ${project} ${worktree} ${task}`;
const agentIn = (id, worktreeId = 'W', projectId = 'P') => ({ id, worktreeId, projectId });
/** A record already begun, with the spawning threads in it. */
const begun = { since: 1, entries: { A: { id: 'A', parent: null, startedBy: 'you', at: 1 }, B: { id: 'B', parent: null, startedBy: 'you', at: 1 } }, used: [] };
const run = (agents, lines, seen, now = T0 + 120_000) =>
  reconcile(begun, [agentIn('A'), agentIn('B'), ...agents], lines.map(parseSpawnLine), { now, seenAt: (id) => seen[id] ?? 0 });

test('Given a spawn-log line from agent A in worktree W at 12:00:00 and a new agent in W at 12:00:12, then its parent is A and startedBy is "thread"', () => {
  const l = parseSpawnLine(line('2026-11-28T12:00:00Z', 'A', 'W', 'P', 'write the tests for the cart sync'));
  assert.deepEqual(l, { at: T0, agentId: 'A', projectId: 'P', worktreeId: 'W', task: 'write the tests for the cart sync' });
  const rec = run([agentIn('N')], [line('2026-11-28T12:00:00Z', 'A')], { N: T0 + 12_000 });
  assert.deepEqual(rec.entries.N, { id: 'N', parent: 'A', startedBy: 'thread', by: 'A', at: T0 + 12_000 });
});

test('Given 12:00:45, or another worktree, then it\'s "you" with no parent', () => {
  const late = run([agentIn('N')], [line('2026-11-28T12:00:00Z', 'A')], { N: T0 + 45_000 });
  assert.deepEqual(late.entries.N, { id: 'N', parent: null, startedBy: 'you', at: T0 + 45_000 });
  const elsewhere = run([agentIn('N', 'W2')], [line('2026-11-28T12:00:00Z', 'A')], { N: T0 + 12_000 });
  assert.equal(elsewhere.entries.N.startedBy, 'you');
  assert.equal(elsewhere.entries.N.parent, null);
  // Nor from another project with the same worktree id, nor before its line.
  assert.equal(run([agentIn('N', 'W', 'P2')], [line('2026-11-28T12:00:00Z', 'A')], { N: T0 + 12_000 }).entries.N.startedBy, 'you');
  assert.equal(run([agentIn('N')], [line('2026-11-28T12:00:00Z', 'A')], { N: T0 - 20_000 }).entries.N.startedBy, 'you');
});

test('Given two log lines and two new agents, then they pair oldest first', () => {
  const lines = [line('2026-11-28T12:00:05Z', 'B'), line('2026-11-28T12:00:00Z', 'A')];
  const rec = run([agentIn('N2'), agentIn('N1')], lines, { N1: T0 + 8_000, N2: T0 + 10_000 });
  assert.equal(rec.entries.N1.parent, 'A');
  assert.equal(rec.entries.N2.parent, 'B');
  // A line pairs once, on this refresh or a later one.
  const later = reconcile(rec, [agentIn('A'), agentIn('B'), agentIn('N1'), agentIn('N2'), agentIn('N3')], lines.map(parseSpawnLine), {
    now: T0 + 120_000,
    seenAt: (id) => (id === 'N3' ? T0 + 12_000 : 0),
  });
  assert.equal(later.entries.N3.startedBy, 'you');
});

test('Given a new agent seen a moment ago, then it waits for the app\'s own start before it\'s guessed at', () => {
  const rec = run([agentIn('N')], [], { N: T0 }, T0 + 500);
  assert.equal(rec.entries.N, undefined);
  assert.equal(run([agentIn('N')], [], { N: T0 }, T0 + 2_500).entries.N.startedBy, 'you');
});

test("Given the line S32's guard writes, with nebula's ids, then it parses", () => {
  assert.deepEqual(parseSpawnLine('2026-11-18T11:06:40Z agent-7 proj-3 wt-12 write the tests'), {
    at: Date.parse('2026-11-18T11:06:40Z'),
    agentId: 'agent-7',
    projectId: 'proj-3',
    worktreeId: 'wt-12',
    task: 'write the tests',
  });
});

test('Given lines that aren\'t the log\'s format, then they\'re skipped', () => {
  assert.equal(parseSpawnLine(''), null);
  assert.equal(parseSpawnLine('not-a-time A P W task'), null);
  assert.equal(parseSpawnLine('2026-11-28T12:00:00Z A P'), null);
  assert.deepEqual(parseSpawnLine('2026-11-28T12:00:00Z A P W'), { at: T0, agentId: 'A', projectId: 'P', worktreeId: 'W', task: '' });
});

// ---- a parent that's gone ----

test('Given a parent deleted in nebula, then its children\'s parent becomes null on the next refresh and startedBy stays', () => {
  const rec = {
    since: 1,
    entries: {
      L: { id: 'L', parent: null, startedBy: 'you', at: 1 },
      C1: { id: 'C1', parent: 'L', startedBy: 'lead', by: 'L', at: 2 },
      C2: { id: 'C2', parent: 'C1', startedBy: 'thread', by: 'C1', at: 3 },
    },
    used: [],
  };
  const o = { now: 1_000_000, seenAt: () => 0 };
  const next = reconcile(rec, [agentIn('C1'), agentIn('C2')], null, o);
  assert.equal(next.entries.L, undefined);
  assert.deepEqual(next.entries.C1, { id: 'C1', parent: null, startedBy: 'lead', by: 'L', at: 2 });
  assert.equal(next.entries.C2.parent, 'C1');
  // Just started and not in the store yet: kept, and so is its child's parent.
  const arriving = { ...rec, entries: { ...rec.entries, L: { ...rec.entries.L, at: 999_000 } } };
  assert.equal(reconcile(arriving, [agentIn('C1')], null, o).entries.C1.parent, 'L');
});

// ---- leads ----

test("Given a lead whose agent id is on its card, then isLeadThread() says yes whatever its name; given a thread named 'Lead storefront' that no card or Settings names, then no", () => {
  const cards = { shop: { lead: { agentId: 'lead1', model: 'opus', notes: '' } } };
  const MAIN = { is_main: true };
  const PROJECT = { name: 'storefront' };
  const rec = { since: 100, entries: { lead1: { id: 'lead1', parent: null, startedBy: 'you', at: 200 }, t1: { id: 't1', parent: null, startedBy: 'you', at: 300 } }, used: [] };
  const known = { ids: leadIds(cards, { agentId: 'top1' }), before: (id) => fromBefore(rec, id) };
  assert.equal(isLeadThread({ id: 'lead1', name: 'Fix the cart', recent_prompts: [] }, { is_main: false }, PROJECT, known), true);
  assert.equal(isLeadThread({ id: 'top1', name: 'Agent 3', recent_prompts: [] }, MAIN, PROJECT, known), true);
  assert.equal(isLeadThread({ id: 't1', name: 'Lead storefront', recent_prompts: [] }, MAIN, PROJECT, known), false);
  // Started by another window and so not in this record yet: still not one.
  assert.equal(isLeadThread({ id: 'x9', name: 'Lead storefront', recent_prompts: [] }, MAIN, PROJECT, known), false);
  // A lead from before the record began, that no card names: its name still says so.
  const old = { ...rec, entries: { ...rec.entries, old1: { id: 'old1', parent: null, startedBy: 'you', at: 50, before: true } } };
  const knownOld = { ids: known.ids, before: (id) => fromBefore(old, id) };
  assert.equal(isLeadThread({ id: 'old1', name: 'Lead storefront', recent_prompts: [] }, MAIN, PROJECT, knownOld), true);
  // Before the record has begun at all, names and prompts count as they did.
  assert.equal(fromBefore(EMPTY_LINEAGE, 'anything'), true);
});

test('Given the first refresh, then agents already there are marked as from before the record', () => {
  const first = reconcile(EMPTY_LINEAGE, [agentIn('a1')], [], { now: 50_000, seenAt: () => 0 });
  assert.equal(first.since, 50_000);
  assert.equal(first.entries.a1.before, true);
  const second = reconcile(first, [agentIn('a1'), agentIn('a2')], [], { now: 60_000, seenAt: () => 0 });
  assert.equal(second.entries.a2.before, undefined);
  assert.equal(fromBefore(second, 'a1'), true);
  assert.equal(fromBefore(second, 'a2'), false);
});

test('Given storage that was saved, then lineageOf() reads it from memory after the first read', () => {
  fresh();
  saveLineage(withStart(EMPTY_LINEAGE, 'z1', byYou(), 1));
  localStorage.clear();
  assert.equal(lineageOf('z1').startedBy, 'you');
  assert.equal(lineageOf('nope'), null);
  assert.ok(lineageRecord().entries.z1);
});

test("Given a machine whose threads aren't in yet, then what's kept of them stays (S188)", () => {
  const mine = { id: 'pc1', parent: 'pc0', startedBy: 'you', at: 1, sure: true };
  const rec = { ...EMPTY_LINEAGE, since: 1, entries: { pc1: mine } };
  const look = (partial) => reconcile(rec, [{ id: 'mac1', worktreeId: 'w', projectId: 'p' }], [], { now: 1e9, seenAt: () => 1, partial }).entries;
  assert.deepEqual(look(true).pc1, mine);
  assert.equal(look(false).pc1, undefined);
});
