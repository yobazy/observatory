// The runner with the store, the connection and the app's calls stubbed.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const t = (globalThis.__level = {});
const STUBS = {
  './store': 'export const getState = () => globalThis.__level.state; export const flash = (m) => globalThis.__level.said.push(m);',
  './hubs': 'export const invokeOn = (m, cmd, args) => globalThis.__level.invoke(m, cmd, args);',
  './client': 'export const readCardSources = (p) => globalThis.__level.sources(p);',
};
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.endsWith('/machineLevelRunner.ts')) {
      if (STUBS[spec]) return { url: `data:text/javascript,${encodeURIComponent(STUBS[spec])}`, shortCircuit: true };
      if (spec.startsWith('./')) return next(`${spec}.ts`, ctx);
    }
    return next(spec, ctx);
  },
});
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
const { levelSaid, levelsVersion, readFailed, readLevels, resetCard, setLeadDecides, setLevel, setLevelThere, watchLevels } = await import('../src/nebula/machineLevelRunner.ts');
const { cardFor, draftCard, saveCard, saveLead } = await import('../src/nebula/cards.ts');

const repo = '/data/repos/shop';
const files = [{ path: 'package.json', text: JSON.stringify({ scripts: { test: 'vitest', lint: 'eslint .' } }) }];
let n = 0;
beforeEach(() => {
  // A project of its own for each test, so no card is left from the last.
  t.id = `pc-${++n}`;
  t.there = {};
  t.said = [];
  t.fails = false;
  t.state = {
    projects: { [t.id]: { id: t.id, repo_path: repo } },
    machineOf: { [t.id]: 'pc' },
    hubs: { pc: { state: 'connected' } },
    prefs: { permissionsDefault: 'free' },
    agents: {},
  };
  t.sources = async () => ({ files, isGitRepo: true });
  t.invoke = async (machine, cmd, args) => {
    if (t.fails) throw new Error('connection lost');
    if (cmd === 'read_settings') return { projects: { [repo]: { ...t.there } } };
    if (cmd === 'read_desktop_prefs') return {};
    assert.deepEqual([machine, cmd, args.repo], ['pc', 'write_project_setting', repo]);
    t.there[args.field] = args.value;
  };
});

test("reading a machine's level keeps what the project's files draft, its checks among them", async () => {
  await readLevels();
  const { permissions, ...rest } = cardFor(t.id);
  assert.ok(rest.checks.length, 'its checks are drafted');
  assert.equal(permissions, 'ask');
  const { permissions: _none, ...draft } = draftCard({ files, isGitRepo: true });
  assert.deepEqual(rest, draft);
  assert.deepEqual(t.there, {}, 'reading writes nothing on the machine');
});

test('a project whose files cannot be read is left without a card', async () => {
  t.sources = async () => Promise.reject(new Error('gone'));
  await readLevels();
  assert.equal(cardFor(t.id), null);
});

test('resetting to the default is saved on the machine, as the level the default names', async () => {
  saveCard(t.id, { ...draftCard({ files, isGitRepo: true }), permissions: 'ask' });
  t.there.permissions = 'ask';
  resetCard(t.id, { permissions: undefined });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(t.there.permissions, 'free');
  assert.equal(cardFor(t.id).permissions, undefined);
});

test("a pick the machine didn't save leaves the card as it was, and says so", async () => {
  t.fails = true;
  const base = { ...draftCard({ files, isGitRepo: true }), permissions: 'ask' };
  saveCard(t.id, base);
  assert.equal(await setLevel(t.state.projects[t.id], 'free', base), false);
  assert.equal(cardFor(t.id).permissions, 'ask');
  assert.deepEqual(t.said, ["Couldn't change permissions on pc: connection lost"]);
});

test("this machine's own project only changes its card", async () => {
  t.state.machineOf = {};
  t.fails = true;
  assert.equal(await setLevel(t.state.projects[t.id], 'free', draftCard({ files, isGitRepo: true })), true);
  assert.equal(cardFor(t.id).permissions, 'free');
});

// ---- the lead deciding deletes (S156) ----

const lead = (agentId) => ({ agentId, model: '', notes: '' });
const review = (over = {}) => ({ ...draftCard({ files, isGitRepo: true }), permissions: 'review', ...over });

test("turning the lead's deciding on and off is saved on the project's machine first", async () => {
  saveCard(t.id, review());
  assert.equal(await setLeadDecides(t.state.projects[t.id], 'lead-1', cardFor(t.id)), true);
  assert.deepEqual([t.there.lead_decides, cardFor(t.id).leadDecides], ['lead-1', 'lead-1']);
  assert.equal(await setLeadDecides(t.state.projects[t.id], undefined, cardFor(t.id)), true);
  assert.deepEqual([t.there.lead_decides, cardFor(t.id).leadDecides], ['', undefined]);
  t.fails = true;
  assert.equal(await setLeadDecides(t.state.projects[t.id], 'lead-1', cardFor(t.id)), false);
  assert.equal(cardFor(t.id).leadDecides, undefined);
  assert.deepEqual(t.said, ["Couldn't change who decides on pc: connection lost"]);
});

test('a lead restarted here keeps deciding, on its machine too; a removed one does not', async () => {
  t.there = { permissions: 'review', lead_decides: 'lead-1' };
  saveCard(t.id, review({ lead: lead('lead-1'), leadDecides: 'lead-1' }));
  saveLead(t.id, lead('lead-2'));
  assert.equal(cardFor(t.id).leadDecides, 'lead-2');
  t.state.agents = { 'lead-1': { archived: true }, 'lead-2': { archived: false } };
  await readLevels();
  assert.equal(t.there.lead_decides, 'lead-2');
  // Removed, then another started: nobody turned it on for that one.
  saveLead(t.id, undefined);
  saveLead(t.id, lead('lead-3'));
  assert.equal(cardFor(t.id).leadDecides, 'lead-2');
});

test("what the machine says wins over the card, and a machine where it's off stays off", async () => {
  t.state.agents = { 'lead-1': { archived: false }, 'lead-2': { archived: false } };
  saveCard(t.id, review({ lead: lead('lead-1'), leadDecides: 'lead-1' }));
  t.there = { permissions: 'review' };
  await readLevels();
  assert.equal(cardFor(t.id).leadDecides, undefined);
  t.there = { permissions: 'review', lead_decides: 'lead-2' };
  await readLevels();
  assert.equal(cardFor(t.id).leadDecides, 'lead-2');
  assert.deepEqual(t.there, { permissions: 'review', lead_decides: 'lead-2' });
});

test("a level picked for another machine's copy is written there, and its card drafted when it has none here", async () => {
  assert.equal(cardFor(t.id), null);
  assert.equal(await setLevelThere(t.state.projects[t.id], 'free'), true);
  assert.equal(t.there.permissions, 'free');
  const card = cardFor(t.id);
  assert.equal(card.permissions, 'free');
  assert.ok(card.checks.length, 'drafted from its files, checks and all');
});

test("a copy that can't be reached keeps its level, and says so", async () => {
  t.fails = true;
  assert.equal(await setLevelThere(t.state.projects[t.id], 'free'), false);
  assert.deepEqual(t.there, {});
  assert.deepEqual(t.said, ["Couldn't change permissions on pc: connection lost"]);
});

test("a copy whose files can't be read isn't given a blank card", async () => {
  t.sources = async () => Promise.reject(new Error('gone'));
  assert.equal(await setLevelThere({ ...t.state.projects[t.id], name: 'shop' }, 'review'), false);
  assert.deepEqual(t.there, {});
  assert.equal(cardFor(t.id), null);
  assert.deepEqual(t.said, ["Couldn't read shop on pc."]);
});

test("a machine's level is unknown until it's read, then is what the machine said, whatever this Mac's default is", async () => {
  // This Mac's default is Run free (beforeEach) and pc's project sets nothing: pc asks.
  assert.equal(levelSaid(t.id), undefined);
  let told = 0;
  const stop = watchLevels(() => told++);
  const before = levelsVersion();
  await readLevels();
  assert.equal(levelSaid(t.id), 'ask');
  assert.equal(told, 1);
  assert.equal(levelsVersion(), before + 1);
  // The same word again is no news.
  await readLevels();
  assert.equal(told, 1);
  stop();
});

test("a machine that can't be read leaves its level unknown and says the read failed, until one works", async () => {
  t.fails = true;
  await readLevels();
  assert.equal(levelSaid(t.id), undefined);
  assert.equal(readFailed('pc'), true);
  t.fails = false;
  await readLevels();
  assert.equal(readFailed('pc'), false);
  assert.equal(levelSaid(t.id), 'ask');
});

test("a read begun before a pick doesn't put the older level back when it returns", async () => {
  // pc holds Ask me. The read is held at its first answer while a pick is written.
  let release;
  const held = new Promise((r) => (release = r));
  const answer = t.invoke;
  t.invoke = async (machine, cmd, args) => {
    if (cmd === 'read_settings') {
      const was = await answer(machine, cmd, args);
      await held;
      return was;
    }
    return answer(machine, cmd, args);
  };
  const reading = readLevels();
  assert.equal(await setLevelThere(t.state.projects[t.id], 'free'), true);
  release();
  await reading;
  assert.equal(levelSaid(t.id), 'free');
  assert.equal(cardFor(t.id).permissions, 'free');
  assert.equal(t.there.permissions, 'free');
  // The next read, begun after the pick, is believed again.
  t.there.permissions = 'review';
  await readLevels();
  assert.equal(levelSaid(t.id), 'review');
});

test('a level written to a machine is its level from then on', async () => {
  await setLevelThere(t.state.projects[t.id], 'review');
  assert.equal(levelSaid(t.id), 'review');
});
