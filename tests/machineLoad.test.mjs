import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };

const { GB, STALE_MS, diskFolder, gb, healthParts, heavyLine, lowWhenLost, memoryFloor, meters, pressureAt, shortage, threadLimit } = await import('../src/nebula/machineLoad.ts');
const { blameMemory } = await import('../src/nebula/offlineThread.ts');
const { launchPlan, waitingWords } = await import('../src/nebula/launchOrder.ts');
const { afterThrow, refusedAway } = await import('../src/nebula/unsent.ts');
const { cancelPendingTask, loadBatches, updateTask, newTaskBatch, startAnyway, queueNewTask, allBatches } = await import('../src/nebula/batch.ts');

const NOW = 10_000_000;
const mem = (total, available, swap_total = 0, swap_free = 0) => ({ total: total * GB, available: available * GB, swap_total: swap_total * GB, swap_free: swap_free * GB });
const disk = (path, free, total = 512) => ({ path, free: free * GB, total: total * GB });
const load = (memory, disks = [disk('/data', 100)], cpus = 16) => ({ cpus, memory, disks, heavy: { running: [], waiting: [] } });
/** pc as it was measured on 2026-12-19: 13 of 31 GB available, the swap full. */
const PC = load(mem(31, 13, 7, 0));

const card = (over = {}) => ({ description: '', skills: [], skillNotes: {}, taskKinds: [], policy: 'isolated', concurrency: 1, isHome: false, homeFolder: null, schedulingInstruction: '', ...over });
const cards = { shared: card({ policy: 'shared', concurrency: 1 }) };
const agent = (id, status = 'running') => ({ id, worktree_id: 'w', name: id, status, archived: false, status_changed_at: 0, kind: 'claude', recent_prompts: [] });
const running = (ids) => Object.fromEntries(ids.map((id) => [id, agent(id)]));

/** Where each project is: its machine, and the folder its worktrees go in. */
const PROJECTS = { shop: ['pc', '/data'], blog: ['pc', '/home'], shared: ['pc', '/data'], notes: [null, '/Users/me'] };
let seq = 0;
const task = (projectId, over = {}) => ({ ...newTaskBatch({ text: 'x', projectId }, cards, `t${++seq}`).tasks[0], id: `${projectId}-${seq}`, ...over });
/** The plan with each machine's load; agents named pc-… run on pc. */
const plan = (tasks, agents, loads, pref, gone = []) => {
  const limits = {
    globalCap: 4,
    laneCap: () => 1,
    room: {
      ofTask: (t) => PROJECTS[t.projectId][0],
      ofAgent: (a) => (a.id.startsWith('pc-') ? 'pc' : null),
      limit: (m) => threadLimit(pref, loads[m ?? 'mac']),
      name: (m) => m ?? 'this Mac',
      laneName: (l) => l,
      away: (m) => (gone.includes(m) ? `${m} can't be reached` : null),
      short: (m, t, growing, idle) => loads[m ?? 'mac'] && shortage(loads[m ?? 'mac'], PROJECTS[t.projectId][1], growing, m ?? 'this Mac', idle),
    },
  };
  const { launch, waits } = launchPlan(tasks, agents, limits, NOW);
  return { launch: launch.map((t) => t.id), why: (t) => waits.get(t.id)?.why, waits };
};

test('a fifth task starts on pc with its swap full and 13 GB available', () => {
  const t = task('shop');
  assert.deepEqual(plan([t], running(['pc-1', 'pc-2', 'pc-3', 'pc-4']), { pc: PC }).launch, [t.id]);
});

test('low memory on pc holds its tasks with the reason, and not one for this Mac behind them', () => {
  const [a, b, c] = [task('shop'), task('blog'), task('notes')];
  const got = plan([a, b, c], running(['pc-1']), { pc: load(mem(31, 2, 7, 0)), mac: load(mem(16, 6)) });
  assert.deepEqual(got.launch, [c.id]);
  assert.equal(got.why(a), 'memory is low on pc (2 GB of 31 GB free)');
  assert.equal(got.why(b), 'memory is low on pc (2 GB of 31 GB free)');
});

test("a low disk holds only the project whose worktrees are on it", () => {
  const [a, b] = [task('shop'), task('blog')];
  const got = plan([a, b], {}, { pc: load(mem(31, 13), [disk('/data', 12), disk('/home', 13, 45)]) });
  assert.deepEqual(got.launch, [b.id]);
  assert.equal(got.why(a), 'disk is low on pc (12 GB of 512 GB free)');
});

test('one pass starts only as many as the memory holds, counting those just started', () => {
  const five = [1, 2, 3, 4, 5].map(() => task('shop'));
  // 6.2 GB has to stay free, and each start counts for 1 GB: 7.3, then 6.3, then too little.
  const got = plan(five, {}, { pc: load(mem(31, 7.3, 7, 0)) });
  assert.deepEqual(got.launch, five.slice(0, 2).map((t) => t.id));
  assert.equal(got.why(five[2]), 'memory is low on pc (7.3 GB of 31 GB free, with 2 threads just started)');
  // One launched 20 s ago is counted; one from five minutes ago is in the reading.
  const launched = (ago) => task('shop', { state: 'launched', agentId: 'pc-1', launchedAt: NOW - ago });
  const waiting = task('shop');
  const tight = { pc: load(mem(31, 6.5, 7, 0)) };
  assert.deepEqual(plan([launched(20_000), waiting], running(['pc-1']), tight).launch, []);
  assert.deepEqual(plan([launched(300_000), waiting], running(['pc-1']), tight).launch, [waiting.id]);
});

test("each machine's own threads count toward its limit, and the wait says so", () => {
  const t = task('shop');
  const agents = running(['pc-1', 'pc-2', 'mac-1', 'mac-2', 'mac-3']);
  assert.equal(plan([t], agents, { pc: PC }, 2).why(t), '2 threads are running on pc, and its limit is 2');
  assert.deepEqual(plan([t], agents, { pc: PC }, 3).launch, [t.id]);
});

test('a task held by its own project holds no other, and says which project', () => {
  const [a, b, c] = [task('shared'), task('shared'), task('shop')];
  const got = plan([a, b, c], {}, { pc: PC });
  assert.deepEqual(got.launch, [a.id, c.id]);
  assert.deepEqual(got.waits.get(b.id), { why: '1 task is running in shared, and its limit is 1', own: true });
});

test('Start anyway starts one task whatever is short, and leaves the rest', () => {
  const low = { pc: load(mem(31, 1)) };
  const busy = running(['pc-1']);
  const [first, second] = ['a', 'b'].map((text) => queueNewTask({ text, projectId: 'shop' }, {}));
  assert.equal(startAnyway(first.id, first.tasks[0].id, 'load'), true);
  const tasks = () => allBatches().flatMap((b) => b.tasks);
  assert.deepEqual(plan(tasks(), busy, low).launch, [first.tasks[0].id]);
  assert.equal(plan(tasks(), busy, low).waits.has(second.tasks[0].id), true);
});

test('Start anyway waits for a machine out of reach, pass after pass, and starts once it is back', () => {
  const [a, b] = [task('shop', { loadOverride: true }), task('notes')];
  const short = { pc: load(mem(31, 2, 7, 0)), mac: load(mem(16, 12)) };
  // It was let through as the machine dropped, so it's back in line with its override still on.
  const back = { ...a, ...afterThrow(a, refusedAway('pc')), loadOverride: true };
  for (let pass = 0; pass < 20; pass++) {
    const got = plan([back, b], {}, short, undefined, ['pc']);
    assert.deepEqual(got.launch, [b.id]);
    assert.deepEqual(got.waits.get(a.id), { why: "pc can't be reached", own: true }, 'and the board offers no Start anyway');
  }
  assert.deepEqual(plan([back], running(['pc-1']), short).launch, [a.id]);
});

test('with no thread running there, low memory never holds the first one: nothing would ever free any', () => {
  for (const m of [mem(2, 1.4), mem(4, 2.9, 1, 0), mem(8, 2.8, 2, 0.1), mem(31, 0), mem(0, 0)]) {
    const [a, b] = [task('shop'), task('shop')];
    assert.equal(plan([a, b], {}, { pc: load(m) }).launch[0], a.id);
  }
  // A full disk does hold it: the worktree wouldn't fit.
  assert.deepEqual(plan([task('shop')], {}, { pc: load(mem(31, 20), [disk('/data', 1)]) }).launch, []);
});

test('a machine that cannot be read goes by the old count of four', () => {
  assert.equal(threadLimit(undefined, null), 4);
  const t = task('shop');
  assert.deepEqual(plan([t], running(['pc-1', 'pc-2', 'pc-3']), { pc: null }).launch, [t.id]);
  assert.equal(plan([t], running(['pc-1', 'pc-2', 'pc-3', 'pc-4']), { pc: null }).why(t), '4 threads are running on pc, and its limit is 4');
});

test("the automatic limit goes by a machine's cores and memory, and a set one is kept", () => {
  assert.equal(threadLimit(undefined, PC), 10);
  assert.equal(threadLimit(undefined, load(mem(16, 8), [], 8)), 5);
  assert.equal(threadLimit(undefined, load(mem(8, 4), [], 8)), 4);
  assert.equal(threadLimit(undefined, load(mem(128, 90), [], 32)), 12);
  assert.equal(threadLimit(3, PC), 3);
  assert.equal(threadLimit(0, PC), 10);
});

// The same machines as load/turns_tests.rs: both sides must call memory low at once.
test('full swap doubles what must stay free', () => {
  assert.equal(memoryFloor(mem(30, 13)), 3 * GB);
  assert.equal(memoryFloor(mem(30, 13, 7, 0)), 6 * GB);
  assert.equal(memoryFloor(mem(8, 0)), 1.5 * GB);
  assert.equal(memoryFloor(mem(2, 0)), 0.5 * GB);
  assert.equal(memoryFloor(mem(128, 0)), 4 * GB);
});

test("a machine's health shows its memory and its fullest disk, each marked when low", () => {
  const l = load(mem(31, 2), [disk('/data', 97, 488), disk('/home', 13, 45)]);
  assert.deepEqual(healthParts(l), [
    { text: 'Memory 2 GB of 31 GB free', low: true },
    { text: 'Disk 13 GB of 45 GB free', low: false },
  ]);
  assert.deepEqual(healthParts(load(null, [])), []);
  assert.equal(gb(1.94 * GB), '1.9 GB');
  assert.equal(heavyLine({ running: [{ what: 'cargo test', place: 'lead-desk' }], waiting: [{}, {}] }), 'cargo test in lead-desk · 2 waiting');
  assert.equal(heavyLine({ running: [], waiting: [] }), null);
  assert.equal(diskFolder('/data/repos/shop/'), '/data/repos');
  assert.equal(diskFolder('/shop'), '/');
});

test('the count of waiting tasks gives the reason only when they share one', () => {
  const w = (...whys) => new Map(whys.map((why, i) => [String(i), { why, own: false }]));
  assert.equal(waitingWords(2, w('memory is low on pc', 'memory is low on pc')), '2 waiting: memory is low on pc');
  assert.equal(waitingWords(2, w('memory is low on pc', 'disk is low on pc')), '2 waiting');
  // One of them is held by a budget, which isn't in the list.
  assert.equal(waitingWords(2, w('memory is low on pc')), '2 waiting');
});

test('cancelling a queued task survives reload and cannot withdraw a launch already in progress', () => {
  const batch = queueNewTask({ text: 'withdraw', projectId: 'shop' }, {});
  const id = batch.tasks[0].id;
  assert.equal(cancelPendingTask(batch.id, id), true);
  const saved = loadBatches().find((b) => b.id === batch.id);
  assert.equal(saved.tasks[0].state, 'cancelled');
  assert.deepEqual(plan(saved.tasks, {}, { pc: load(mem(31, 24)) }).launch, []);
  assert.equal(startAnyway(batch.id, id, 'load'), false);

  const other = queueNewTask({ text: 'already claimed', projectId: 'shop' }, {});
  updateTask(other.id, other.tasks[0].id, { state: 'launching' });
  assert.equal(cancelPendingTask(other.id, other.tasks[0].id), false);
});

test('a meter says how full it is, and is over only when the machine is', () => {
  const at = (used, asking, memory = mem(32, 16)) => meters({ ...load(memory, [], 12), cpu: { used, load: asking } });
  assert.deepEqual(at(0.45, 5), [
    { id: 'cpu', share: 0.45, level: 'ok', value: '45%', detail: '5.4 of 12 cores', note: undefined },
    { id: 'memory', share: 0.5, level: 'ok', value: '50%', detail: '16 GB of 32 GB', note: undefined },
  ]);
  const cpu = (...a) => [at(...a)[0].level, at(...a)[0].note];
  assert.deepEqual(cpu(0.85, 12), ['near', undefined]);
  assert.deepEqual(cpu(0.85, 39.5), ['over', 'Overloaded: 40 processes want its 12 cores']);
  assert.deepEqual(cpu(1, 11), ['over', 'Overloaded: every core is busy']);
  // Many waiting for a disk, with the cores free, isn't the CPU's trouble.
  assert.deepEqual(cpu(0.2, 40), ['ok', undefined]);
  // Memory is over exactly where new tasks are held: 3.2 GB of 32 here.
  const memory = (free) => at(0.1, 1, mem(32, free))[1].level;
  assert.deepEqual([memory(3.1), memory(3.3), memory(5)], ['over', 'near', 'ok']);
});

test("an older server's load has no CPU meter, and one that can't be read has none", () => {
  assert.deepEqual(meters(PC).map((m) => m.id), ['memory']);
  assert.deepEqual(meters({ ...load(null), cpu: null }), []);
});

/** pc's connection through `steps` ([state, when]), last read as low at
 *  `lowAt`: whether it's said to have been low, after each. */
const outage = (lowAt, steps) => {
  let was = { url: 'https://pc', state: 'connected' };
  let low = false;
  return steps.map(([state, at]) => {
    const link = { url: 'https://pc', state };
    low = lowWhenLost(was, link, low, lowAt, at);
    was = link;
    return low;
  });
};

test('a machine that was low as it dropped is said to have been for the whole outage, retries and all, until it is back', () => {
  const hour = 3_600_000;
  assert.deepEqual(
    outage(NOW, [['unreachable', NOW + 70_000], ['connecting', NOW + hour], ['unreachable', NOW + hour + 5000], ['unreachable', NOW + 9 * hour]]),
    [true, true, true, true],
  );
  // Back, then lost again much later: the old reading says nothing about that.
  assert.deepEqual(outage(NOW, [['unreachable', NOW + 1000], ['connected', NOW + 5000], ['unreachable', NOW + hour]]), [true, false, false]);
});

test("low memory isn't blamed without a low reading that was recent as the machine dropped", () => {
  assert.deepEqual(outage(NOW, [['unreachable', NOW + STALE_MS]]), [false]);
  assert.deepEqual(outage(undefined, [['unreachable', NOW], ['connecting', NOW + 1000]]), [false, false]);
  const [here, gone] = ['connected', 'unreachable'].map((state) => ({ url: 'https://pc', state }));
  // Never connected this run, taken out of Settings, or another machine by the same name.
  assert.equal(lowWhenLost(undefined, gone, false, NOW, NOW), false);
  assert.equal(lowWhenLost(gone, undefined, true, NOW, NOW), false);
  assert.equal(lowWhenLost({ ...here, url: 'https://old-pc' }, gone, true, NOW, NOW), false);
});

test("a server found off, and this Mac's own network, come before low memory", () => {
  const found = (state) => ({ probe: { state, detail: '' } });
  assert.equal(blameMemory(true, found('asleep'), true), true);
  assert.equal(blameMemory(true, undefined, true), true);
  assert.equal(blameMemory(true, found('server_off'), true), false);
  assert.equal(blameMemory(true, found('asleep'), false), false);
  assert.equal(blameMemory(false, found('asleep'), true), false);
});

test('only recent evidence of low memory survives a missed poll', () => {
  const at = pressureAt(undefined, { memory: mem(31, 2, 23, 0) }, NOW);
  assert.equal(at, NOW);
  assert.equal(pressureAt(at, null, NOW + 1000), NOW);
  assert.equal(pressureAt(undefined, null, NOW), undefined);
  assert.equal(pressureAt(at, { memory: mem(31, 12) }, NOW + 2000), undefined);
});
