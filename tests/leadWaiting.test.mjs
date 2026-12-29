// A lead's open questions in Decisions: one entry a lead, the same on the Mac,
// the phone's list and the icon's count, from one made-up world. The Mac's
// list is its real one (decisions.ts), bundled with Tauri stubbed; the icon's
// is the bundle a serve runs.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { buildIcon } from '../scripts/build-leads.mjs';
import { agent, project, worktree } from './hubFixtures.mjs';

const { leadFrom, leadPlan, planText, movePicks, goneFrom, onLeadCard } = await import('../src/nebula/leadWaiting.ts');
const { decisionsAcross, LEAD_LAST, toRead, triage } = await import('../src/nebula/waiting.ts');
const { answerLine, answerWords } = await import('../src/nebula/leadDesk.ts');
const { suggested } = await import('../src/nebula/replycard.ts');
const { NO_ANSWER, unanswered } = await import('../src/nebula/inboxAnswers.ts');
const { askHash } = await import('../src/nebula/askVersions.ts');

const MIN = 60_000;
const NOW = Date.now();
const RETRIES = 'QUESTION Cart retries: Stop after three tries? | why: Shoppers see it | wait: it keeps trying | A Stop and tell them (my pick): they see it | B Keep trying';
const REFUNDS = 'QUESTION Refunds: From whom? | A Support | B No reply';
/** A log of [kind, text], the last a minute ago, each a minute after the one before. */
const log = (...pairs) => pairs.map(([kind, text], i) => ({ n: i, kind, text, at: (NOW - (pairs.length - i) * MIN) / 1000 }));
const lead = (id, wt, name, over = {}) => agent(id, wt, { name: `Lead ${name}`, status_changed_at: NOW - MIN, ...over });
const answer = (e, i, pick) => answerLine(e.lead.questions[i], answerWords(e.lead.questions[i], pick));

const dir = mkdtempSync(join(tmpdir(), 'lead-waiting-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, 'icon.mjs'), await buildIcon());

/** What the icon counts: the bundle, answered with what it asks to read. */
const icon = (world, logs) =>
  new Promise((done, fail) => {
    const child = execFile(process.execPath, [join(dir, 'icon.mjs')], (e, out, err) => (e ? fail(new Error(err)) : done(out.trim().split('\n').map((l) => JSON.parse(l)))));
    child.stdin.end(`${JSON.stringify({ now: NOW, roster: { leads: [] }, topLead: null, away: [], ...world })}\n${JSON.stringify(logs)}\n`);
  });

const none = () => {};
const el = () => ({ style: { setProperty: none }, dataset: {}, classList: { add: none, remove: none, toggle: none }, setAttribute: none, appendChild: none, addEventListener: none, querySelector: () => null, querySelectorAll: () => [] });
const kept = new Map();
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: none,
  removeEventListener: none,
  localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener: none }),
  location: { search: '', href: 'http://x/', hash: '' },
  document: { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, hidden: false, hasFocus: () => true },
  __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } }, transformCallback: none, invoke: (c, a) => invoke(c, a) },
});
let logs = {};
let slow = 0;
async function invoke(cmd, args) {
  if (cmd === 'thread_transcript' && slow) await new Promise((r) => setTimeout(r, slow));
  if (cmd === 'thread_transcript') return { entries: logs[args.session.replace(/^s-/, '')] ?? [], dropped: 0, turnEndedAt: null };
  return null;
}
const src = resolve(import.meta.dirname, '../src/nebula');
writeFileSync(join(dir, 'entry.ts'), [['decisions', 'useWaiting'], ['store', 'setState'], ['cards', 'saveCard'], ['leadDeskStore', 'noteDesk, reloadDesks'], ['leadCardSend', 'leadStanding']].map(([f, names]) => `export { ${names} } from ${JSON.stringify(join(src, `${f}.ts`))};`).join('\n'));
const react = JSON.stringify(resolve('node_modules/react/index.js'));
// A hook outside a component: it subscribes, which starts the list, and reads.
writeFileSync(join(dir, 'react.mjs'), `export * from ${react};\nimport React from ${react};\nexport default React;\nexport const useEffect = (f) => void f();\nexport const useSyncExternalStore = (sub, read) => (sub(() => {}), read());`);
const { output } = await (
  await rolldown({
    input: join(dir, 'entry.ts'),
    platform: 'node',
    logLevel: 'silent',
    resolve: { alias: { react: join(dir, 'react.mjs') } },
    moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl' },
    transform: { define: { 'import.meta.env.DEV': 'false' } },
  })
).generate({ format: 'esm', codeSplitting: false });
writeFileSync(join(dir, 'app.mjs'), output[0].code);
const mac = await import(pathToFileURL(join(dir, 'app.mjs')).href);
// From here the app's waits run on a clock the tests move, so none hangs on how
// busy the machine is.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
/** `ms` on, a little at a time: what's read on the way has come back before the next bit. */
const later = async (ms) => {
  for (let gone = 0; gone < ms; gone += 10) {
    mock.timers.tick(10);
    await new Promise((r) => setImmediate(r));
  }
};

test('a lead is one entry: its open questions numbered with their letters, and its pick recommended', () => {
  const w = leadFrom(lead('l', 'w', 'shop'), log(['claude', `${RETRIES}\n${REFUNDS}`]));
  assert.deepEqual(w.card.asks.map((a) => [a.n, a.options.map((o) => o.letter).join('')]), [[1, 'AB'], [2, 'AB']]);
  assert.equal(w.card.asks[0].text, '**Cart retries.** Stop after three tries? Shoppers see it. Until you answer, it keeps trying.');
  assert.deepEqual(suggested(w.card), { 1: 'A' });
  assert.deepEqual(w.lead.questions.map((q) => q.name), ['Cart retries', 'Refunds']);
  assert.equal(leadFrom(lead('l', 'w', 'shop'), log(['claude', 'All good.'])), null);
});

test('only letters answer, each as a line that names its question; loose words are your own message', () => {
  const w = leadFrom(lead('l', 'w', 'shop'), log(['claude', `${RETRIES}\n${REFUNDS}`]));
  for (const words of ['yes', 'go with your pick', 'a good idea', 'stop and tell them']) assert.deepEqual(leadPlan(w, {}, words), { answers: [], words });
  assert.equal(planText(leadPlan(w, {}, '1 A, 2 B')), `${answer(w, 0, 'A')}\n${answer(w, 1, 'B')}`);
  // Words beside one answer go with it; beside two they go first, as yours.
  assert.match(planText(leadPlan(w, { 2: 'A' }, 'from Monday')), /^\[observatory\] the user answered "Refunds": A, Support.*from Monday/);
  assert.equal(planText(leadPlan(w, { 1: 'A', 2: 'A' }, 'thanks')), `thanks\n\n${answer(w, 0, 'A')}\n${answer(w, 1, 'A')}`);
  // A letter it doesn't offer, typed in the box, answers nothing; written
  // under Other it goes as written, never dropped.
  assert.deepEqual(leadPlan(w, {}, '1 D'), { answers: [], words: '1 D' });
  assert.match(planText(leadPlan(w, { 1: 'D' }, '')), /answered "Cart retries": D \(your question/);
  // Your words are the only answer there is to a question without letters.
  const bare = leadFrom(lead('l', 'w', 'shop'), log(['claude', 'QUESTION Name: What should it be called?']));
  assert.equal(leadPlan(bare, {}, 'Basket').answers[0].pick, 'Basket');
  // Beside others it has a box of its own, and counts as unanswered till then.
  const mixed = leadFrom(lead('l', 'w', 'shop'), log(['claude', `${REFUNDS}\nQUESTION Name: What should it be called?`]));
  assert.deepEqual(mixed.card.asks.map((a) => !!a.own), [false, true]);
  assert.deepEqual(unanswered(mixed.card, [], { ...NO_ANSWER, picks: { 1: 'A' } }, false), [2]);
  assert.deepEqual(leadPlan(mixed, { 1: 'A', 2: 'X' }, '').answers.map((a) => a.pick), ['A', 'X']);
});

test('what you picked follows its question when another is answered, and is not kept for one reworded', () => {
  const said = log(['claude', `${RETRIES}\n${REFUNDS}`]);
  const was = leadFrom(lead('l', 'w', 'shop'), said);
  const one = leadFrom(lead('l', 'w', 'shop'), [...said, { n: 9, kind: 'you', text: answer(was, 0, 'A'), at: NOW / 1000 }]);
  assert.notEqual(one.n, was.n);
  assert.deepEqual(movePicks(was.card, one.card, { 1: 'B', 2: 'A' }), { 1: 'A' });
  const mine = { ...NO_ANSWER, picks: { 2: 'A' }, seen: { 2: { entry: was.n, hash: askHash(was.card.asks[1]) } } };
  assert.deepEqual(onLeadCard(one, mine).picks, { 1: 'A' });
  const both = leadPlan(was, { 1: 'B', 2: 'A' }, '').answers;
  assert.deepEqual(goneFrom(one, was, both), [1]);
  const reworded = leadFrom(lead('l', 'w', 'shop'), [...said, { n: 9, kind: 'claude', text: 'QUESTION Refunds: Who signs them? | A Support | B Nobody', at: NOW / 1000 }]);
  assert.deepEqual(goneFrom(reworded, was, both), [2]);
  assert.deepEqual(goneFrom(null, was, both), [1, 2]);
});

const THREAD_CARD = '**Done.**\n\n**Needs you**\n1. Ship it?  A today · B Monday\n\n🟠 Keep open: waiting on you';
/** Two projects with a lead each and a thread, with these leads' logs. */
function worldOf(shop, blog, over = {}) {
  logs = { t: log(['you', 'go'], ['claude', THREAD_CARD]), l1: shop, l2: blog };
  return {
    projects: [project('p1', 'shop'), project('p2', 'blog', 1)],
    worktrees: [worktree('w1', 'p1'), worktree('w1b', 'p1', 'fix'), worktree('w2', 'p2')],
    agents: [agent('t', 'w1b', { status_changed_at: NOW - MIN }), lead('l1', 'w1', 'shop', over.l1), lead('l2', 'w2', 'blog', over.l2)],
  };
}
const byId = (xs) => Object.fromEntries(xs.map((x) => [x.id, x]));

/** Who waits on you, as each place has it: the same in all three, or it fails. */
async function everywhere(world, on = {}) {
  const maps = { projects: byId(world.projects), worktrees: byId(world.worktrees), agents: byId(world.agents) };
  // The Mac's own list.
  kept.clear();
  mac.reloadDesks();
  mac.setState({ loaded: true, link: { state: 'connected' }, queue: {}, machineOf: on, ...maps });
  // This Mac's own leads are on their projects' cards; another machine's is found there.
  for (const [p, id] of [['p1', 'l1'], ['p2', 'l2']]) mac.saveCard(p, { lead: on[id] ? null : { agentId: id, model: 'x', notes: '', level: 3, startedAt: 1 } });
  mac.useWaiting();
  for (const a of world.agents) if (a.name.startsWith('Lead ')) mac.noteDesk(a.id, logs[a.id]);
  await later(500);
  const desktop = mac.useWaiting().map((w) => w.agent.id).sort();
  // The phone's, from the shared rule it lists by.
  const leads = new Set(['h/l1', 'h/l2']);
  const machines = [{ hostId: 'h', name: 'h', world: maps }];
  const found = new Map(toRead(machines, NOW, leads, leads).filter((r) => leads.has(r.key)).map((r) => [r.key, leadFrom(r.agent, logs[r.agent.id])]));
  const { waitingFrom } = await import('../src/nebula/waiting.ts');
  found.set('h/t', waitingFrom(maps.agents.t, logs.t));
  const phone = triage(decisionsAcross(machines, found, new Set(), NOW, leads, leads), NOW).fresh.map((d) => d.agent.id).sort();
  const [reads, counted] = await icon(world, logs);
  assert.deepEqual(phone, desktop);
  assert.equal(counted.n, desktop.length);
  for (const r of reads.read) assert.equal(r.last, r.id === 't' ? undefined : LEAD_LAST);
  return desktop;
}

test('the Mac, the phone and its icon count the same, from one world, as questions are asked, answered, reworded and settled', async () => {
  const asked = log(['claude', `${RETRIES}\n${REFUNDS}`]);
  const w = leadFrom(lead('l1', 'w1', 'shop'), asked);
  const quiet = log(['claude', 'Nothing for you.']);
  const then = (...more) => log(['claude', `${RETRIES}\n${REFUNDS}`], ...more);
  assert.deepEqual(await everywhere(worldOf(asked, quiet)), ['l1', 't']);
  assert.deepEqual(await everywhere(worldOf(asked, asked)), ['l1', 'l2', 't'], 'two leads');
  assert.deepEqual(await everywhere(worldOf(asked, asked), { l2: 'pc' }), ['l1', 'l2', 't'], 'one on pc');
  assert.deepEqual(await everywhere(worldOf(then(['you', answer(w, 0, 'A')]), quiet)), ['l1', 't'], 'one of two answered');
  const over = then(['you', answer(w, 0, 'A')], ['claude', 'SETTLED Refunds: not needed']);
  assert.deepEqual(await everywhere(worldOf(over, quiet)), ['t'], 'answered and settled');
  assert.deepEqual(await everywhere(worldOf([...over, { n: 9, kind: 'claude', text: 'QUESTION Refunds: Who signs them? | A Support | B Nobody', at: NOW / 1000 }], quiet)), ['l1', 't'], 'asked again in other words');
  assert.deepEqual(await everywhere(worldOf(asked, quiet, { l1: { status: 'running' } })), ['l1', 't'], 'its desk stands while it works');
  assert.deepEqual(await everywhere(worldOf(quiet, quiet, { l1: { status: 'needs_feedback' } })), ['l1', 't'], 'at a prompt');
  assert.deepEqual(await everywhere(worldOf(asked, quiet, { l1: { status: 'needs_feedback' } })), ['l1', 't'], 'at a prompt with questions open, once');
  assert.deepEqual(await everywhere(worldOf(asked, quiet, { l1: { archived: true } })), ['t'], 'gone');
});

test('just before it goes, an answer to a question answered or taken off elsewhere is held back', async () => {
  const asked = log(['claude', `${RETRIES}\n${REFUNDS}`]);
  await everywhere(worldOf(asked, log(['claude', 'Quiet.'])));
  const w = mac.useWaiting().find((x) => x.agent.id === 'l1');
  const mine = { ...NO_ANSWER, picks: { 1: 'B', 2: 'A' } };
  assert.deepEqual(await mac.leadStanding(w, mine), []);
  logs.l1 = [...asked, { n: 9, kind: 'you', text: answer(w, 0, 'A'), at: NOW / 1000 }];
  assert.deepEqual(await mac.leadStanding(w, mine), [1]);
  logs.l1 = [...logs.l1, { n: 10, kind: 'claude', text: 'SETTLED Refunds: done', at: NOW / 1000 + 1 }];
  assert.equal(await mac.leadStanding(w, mine), 'moved');
});

test('a lead whose prompt is answered while other threads are still being read is listed once', async () => {
  const asked = log(['claude', `${RETRIES}\n${REFUNDS}`]);
  const world = worldOf(asked, log(['claude', 'Quiet.']), { l1: { status: 'needs_feedback' } });
  await everywhere(world);
  // Twelve more to read, four at a time.
  const more = Array.from({ length: 12 }, (_, i) => agent(`m${i}`, 'w1b', { status_changed_at: NOW - MIN }));
  slow = 150;
  const agents = byId([...world.agents, ...more]);
  mac.setState({ agents });
  await later(380);
  mac.setState({ agents: { ...agents, l1: { ...agents.l1, status: 'finished', status_changed_at: NOW } } });
  const seen = [];
  for (let i = 0; i < 30; i++) {
    seen.push(mac.useWaiting().filter((w) => w.agent.id === 'l1').length);
    await later(40);
  }
  slow = 0;
  assert.equal(Math.max(...seen), 1);
  assert.equal(seen.at(-1), 1);
});

test("a lead's question keeps its why and its wait at its end, to draw under it", () => {
  const [w] = [leadFrom(lead('l', 'w', 'shop'), log(['claude', `${RETRIES}\n${REFUNDS}`]))];
  const [retries, refunds] = w.card.asks;
  assert.match(retries.aside, /^Shoppers see it\. Until you answer/);
  assert.ok(retries.text.endsWith(retries.aside));
  assert.equal(refunds.aside, undefined);
});
