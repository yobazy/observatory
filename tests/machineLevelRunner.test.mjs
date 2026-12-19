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
const { readLevels, resetCard, setLevel } = await import('../src/nebula/machineLevelRunner.ts');
const { cardFor, draftCard, saveCard } = await import('../src/nebula/cards.ts');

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
