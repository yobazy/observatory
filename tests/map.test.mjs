import test from 'node:test';
import assert from 'node:assert/strict';

const { mapLayout, talkEdges, withPositions, mapDrop, nextWaiting, placeholderId, starState, ageLabel, NEW_TASK } = await import('../src/nebula/map.ts');

const agent = (id, worktree_id, status = 'running', extra = {}) => ({ id, name: `Agent ${id}`, worktree_id, status, archived: false, ...extra });
const worktrees = {
  wa: { id: 'wa', project_id: 'pa' },
  wa2: { id: 'wa2', project_id: 'pa' },
  wb: { id: 'wb', project_id: 'pb' },
  wc: { id: 'wc', project_id: 'pc' },
};
const projects = [
  { id: 'pa', name: 'alpha' },
  { id: 'pb', name: 'beta' },
];
const leads = { top: 'top', byProject: { pa: 'la', pb: 'lb' } };
const agents = [
  agent('top', 'wc', 'finished'),
  agent('la', 'wa', 'finished'),
  agent('lb', 'wb', 'running'),
  agent('t1', 'wa', 'needs_feedback'),
  agent('t2', 'wa2', 'running'),
  agent('t3', 'wb', 'finished'),
  agent('t4', 'wa', 'running'),
  agent('gone', 'wa', 'running', { archived: true }),
];
const lineage = { t4: { parent: 't1' }, t3: { parent: 'lb' } };

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const star = (m, id) => m.stars.find((s) => s.id === id);

test("Given agents in two projects with leads and a top lead, then mapLayout() puts the top lead first, one lead per project, each thread on its lead's ring, and returns the same positions on a second call", () => {
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  assert.equal(m.stars[0].id, 'top');
  assert.equal(m.stars[0].kind, 'top');
  const leadStars = m.stars.filter((s) => s.kind === 'lead');
  assert.deepEqual(
    leadStars.map((s) => [s.id, s.project]),
    [
      ['la', 'pa'],
      ['lb', 'pb'],
    ],
  );
  // The top lead sits above and between the leads.
  for (const l of leadStars) assert.ok(l.y > m.stars[0].y);
  assert.ok(m.stars[0].x > leadStars[0].x && m.stars[0].x < leadStars[1].x);
  // Ring threads the same distance from their lead; archived ones not drawn.
  const ring = ['t1', 't2'].map((id) => dist(star(m, id), star(m, 'la')));
  assert.ok(Math.abs(ring[0] - ring[1]) < 2, `ring distances ${ring}`);
  assert.ok(dist(star(m, 't3'), star(m, 'lb')) < dist(star(m, 't3'), star(m, 'la')));
  assert.equal(star(m, 'gone'), undefined);
  // A thread's child sits close to it.
  assert.ok(dist(star(m, 't4'), star(m, 't1')) < 70);
  // Same input, same map.
  const again = mapLayout([...agents].reverse(), worktrees, projects, lineage, leads);
  assert.deepEqual(again.stars.map((s) => [s.id, s.x, s.y]).sort(), m.stars.map((s) => [s.id, s.x, s.y]).sort());
  assert.equal(again.width, m.width);
  assert.equal(again.height, m.height);
});

test('Given a project with no lead, then it gets a dim placeholder star named after it', () => {
  const m = mapLayout(agents, worktrees, projects, {}, { top: 'top', byProject: { pa: 'la' } });
  const p = star(m, placeholderId('pb'));
  assert.ok(p);
  assert.equal(p.placeholder, true);
  assert.equal(p.name, 'beta');
  assert.equal(p.kind, 'lead');
  // Its threads hang off it, and the top lead has no line to it.
  assert.ok(m.edges.some((e) => e.from === p.id && e.to === 't3'));
  assert.ok(!m.edges.some((e) => e.to === p.id));
  // lb isn't a lead any more, so it's a thread in beta.
  assert.equal(star(m, 'lb').kind, 'thread');
});

test("Given a thread whose lineage parent is another thread, then its tree edge runs from that thread, and a child with no parent gets an edge from its project's lead", () => {
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  const tree = m.edges.filter((e) => e.kind === 'tree');
  assert.ok(tree.some((e) => e.from === 't1' && e.to === 't4'));
  assert.ok(
    tree.some((e) => e.from === 'la' && e.to === 't1'),
    'no parent: from its lead',
  );
  assert.ok(tree.some((e) => e.from === 'la' && e.to === 't2'));
  assert.ok(tree.some((e) => e.from === 'lb' && e.to === 't3'));
  assert.ok(tree.some((e) => e.from === 'top' && e.to === 'la'));
  // Each thread has exactly one tree line in.
  for (const id of ['t1', 't2', 't3', 't4']) assert.equal(tree.filter((e) => e.to === id).length, 1);
  // A parent that isn't on the map (archived): from the lead instead.
  const m2 = mapLayout(agents, worktrees, projects, { t2: { parent: 'gone' } }, leads);
  assert.ok(m2.edges.some((e) => e.from === 'la' && e.to === 't2'));
});

test('Given a lineage loop, then the layout still places every thread', () => {
  const m = mapLayout(agents, worktrees, projects, { t1: { parent: 't4' }, t4: { parent: 't1' } }, leads);
  assert.ok(star(m, 't1') && star(m, 't4'));
  for (const s of m.stars) assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
});

test('Given S39 entries 1, 5 and 15 minutes old, then the edges are live, fading and absent', () => {
  const now = 1_800_000_000_000;
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  const at = (min) => now - min * 60_000;
  const entries = [
    { at: at(1), from: 't1', to: 'la', kind: 'ask', text: 'which way?' },
    { at: at(5), from: 'la', to: 'lb', kind: 'ask', text: 'can beta store it?' },
    { at: at(15), from: 't3', to: 'lb', kind: 'update', text: 'done' },
  ];
  const edges = talkEdges(entries, m.stars, now);
  const of = (from, to) => edges.find((e) => e.from === from && e.to === to);
  assert.equal(of('t1', 'la').live, true);
  assert.equal(of('t1', 'la').strength, 1);
  assert.equal(of('t1', 'la').kind, 'talk');
  assert.equal(of('la', 'lb').live, false);
  assert.ok(of('la', 'lb').strength > 0 && of('la', 'lb').strength < 1);
  assert.equal(of('t3', 'lb'), undefined);
  assert.equal(edges.length, 2);
});

test("Given a spawn entry, then its line runs to the project's lead, and a name the guard couldn't place matches a star by name", () => {
  const now = 1_800_000_000_000;
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  const edges = talkEdges(
    [
      { at: now - 30_000, from: 't1', to: 'pb', kind: 'spawn', text: 'Started: a task' },
      { at: now - 20_000, from: 't2', to: 'agent LB', kind: 'send', text: 'hello' },
      { at: now - 10_000, from: 't2', to: 'nobody', kind: 'send', text: 'lost' },
    ],
    m.stars,
    now,
  );
  assert.ok(edges.some((e) => e.from === 't1' && e.to === 'lb'));
  assert.ok(edges.some((e) => e.from === 't2' && e.to === 'lb'));
  assert.equal(edges.length, 2);
});

test("Given a saved position for an agent, then it's used; given the agent is gone, then the position is dropped", () => {
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  const { stars, saved } = withPositions(m.stars, { t1: { x: 12, y: 34 }, gone: { x: 1, y: 2 } });
  assert.deepEqual([star({ stars }, 't1').x, star({ stars }, 't1').y], [12, 34]);
  assert.deepEqual(saved, { t1: { x: 12, y: 34 } });
  // The rest stay where the layout put them.
  assert.equal(star({ stars }, 't2').x, star(m, 't2').x);
});

test("Given a drop on another project's lead, the stop dock, or empty space, then mapDrop() returns handoff, stop or move", () => {
  const m = mapLayout(agents, worktrees, projects, lineage, leads);
  const stop = { x: 0, y: m.height - 60, w: 190, h: 60 };
  const lb = star(m, 'lb');
  const la = star(m, 'la');
  assert.deepEqual(mapDrop('t1', { x: lb.x + 10, y: lb.y - 10 }, m.stars, stop), { kind: 'handoff', id: 't1', to: 'lb' });
  assert.deepEqual(mapDrop('t1', { x: 20, y: m.height - 20 }, m.stars, stop), { kind: 'stop', id: 't1' });
  assert.deepEqual(mapDrop('t1', { x: 5, y: 5 }, m.stars, stop), { kind: 'move', id: 't1', x: 5, y: 5 });
  // Its own project's lead is just a move; so is a lead dropped anywhere.
  assert.equal(mapDrop('t1', { x: la.x, y: la.y }, m.stars, stop).kind, 'move');
  assert.equal(mapDrop('la', { x: lb.x, y: lb.y }, m.stars, stop).kind, 'move');
  assert.equal(mapDrop('la', { x: 20, y: m.height - 20 }, m.stars, stop).kind, 'move');
  // New task: on a lead starts there, anywhere else does nothing.
  assert.deepEqual(mapDrop(NEW_TASK, { x: la.x, y: la.y + 20 }, m.stars, stop), { kind: 'new', lead: 'la' });
  assert.deepEqual(mapDrop(NEW_TASK, { x: 5, y: 5 }, m.stars, stop), { kind: 'none' });
});

test('Next waiting steps through the waiting stars and wraps', () => {
  const stars = [
    { id: 'a', state: 'waiting' },
    { id: 'b', state: 'running' },
    { id: 'c', state: 'waiting' },
  ];
  assert.equal(nextWaiting(stars, null), 'a');
  assert.equal(nextWaiting(stars, 'a'), 'c');
  assert.equal(nextWaiting(stars, 'c'), 'a');
  assert.equal(nextWaiting(stars, 'b'), 'a');
  assert.equal(nextWaiting([{ id: 'b', state: 'idle' }], null), null);
});

test('Star colours follow status, and a lead that finished is listening, not done', () => {
  assert.equal(starState('needs_feedback'), 'waiting');
  assert.equal(starState('running'), 'running');
  assert.equal(starState('finished'), 'done');
  assert.equal(starState('finished', 'lead'), 'idle');
  assert.equal(starState('terminated'), 'idle');
  assert.equal(ageLabel(1000, 1000), 'now');
  assert.equal(ageLabel(0, 6 * 60_000), '6m');
});
