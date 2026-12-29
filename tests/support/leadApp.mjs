// The lead's runners as the app runs them (leadRunner.ts, leadCalls.ts and
// the store), bundled once with React and Tauri stubbed, so a test can play a
// lead's turns, your clicks, GitHub and the daemon. Nothing real is reached:
// every command the app would send lands in `invoke` below.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';

const src = resolve(import.meta.dirname, '../../src/nebula');
const dir = mkdtempSync(join(tmpdir(), 'lead-app-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
writeFileSync(
  join(dir, 'entry.ts'),
  [
    ['review', 'saveReview, loadReviews, useReviews, shownReviews'],
    ['triageRunner', 'queueOf'],
    ['reviewRunner', 'useReviewRunner'],
    ['reviewFailedRunner', 'useReviewFailedRunner'],
    ['leadRunner', 'useLeadRunner, setLeadLevel, setLeadMaxTasks, answerLeadAsk, startProjectLead, startTopLead'],
    ['leadCalls', 'useLeadCallRunner, noteReply'],
    ['store', 'getState, setState'],
    ['client', 'handle'],
    ['batchRunner', 'useBatchRunner'],
    ['batch', 'allBatches, updateTask, queueNewTask'],
    ['leadStarts', 'cancelQueuedTask'],
    ['leadHandNote', 'useHandNotes, tellHands'],
    ['leadHandCopy', 'startHand'],
    ['leadBook', 'handOf, isMine'],
    ['leadSharedBook', 'laterOf, HOST'],
    ['landed', 'notePrefsIn'],
    ['deskWork', 'workOf'],
    ['deskRemove', 'removeLeft'],
    ['prs', 'refreshPrs'],
    ['cleanupRunner', 'gitKeeps'],
    ['cards', 'saveCard, allCards'],
    ['leadActions', 'leadActs, updateLeadActs'],
    ['leadActRunner', 'startedTasks'],
    ['leadDeskStore', 'deskRecord, noteDesk, waitingOnYou'],
    ['leadWaiting', 'leadWaiting'],
    ['leadCardSend', 'sendLeadCard'],
    ['leadDeskActions', 'sayToLead'],
    ['queue', 'useQueueRunner, enqueue, sendQueued, limitHeld, asleepWith'],
    ['limits', 'useLimitWatch'],
    ['agentsOutWatch', 'useAgentsOutWatch'],
    ['healthLoad', 'hear'],
    ['actions', 'followUp'],
    ['leadPlanRunner', 'answerPlan'],
    ['leadOpenAsks', 'openAsks'],
  ]
    .map(([file, names]) => `export { ${names} } from ${JSON.stringify(join(src, `${file}.ts`))};`)
    .join('\n'),
);
// Hooks run their effects at once and once, outside any component.
writeFileSync(join(dir, 'react.mjs'), `export * from ${JSON.stringify(pathToFileURL(resolve('node_modules/react/index.js')).href)};
import React from ${JSON.stringify(resolve('node_modules/react/index.js'))};
export default React;
export const useEffect = (f) => void f();
export const useSyncExternalStore = (_, read) => read();`);
// Each copy of the app keeps the machine it was started on, unless a test
// has put its own in place of the harness's since.
writeFileSync(join(dir, 'tauri.mjs'), `const own = globalThis.leadAppInvoke;
export const invoke = (c, a) => (globalThis.leadAppInvoke.harness ? own : globalThis.leadAppInvoke)(c, a);
export class Channel {}
export class Resource {}
export class PluginListener {}
export const convertFileSrc = (x) => x, isTauri = () => true, transformCallback = () => 0, SERIALIZE_TO_IPC_FN = 'x';
export const addPluginListener = async () => ({}), checkPermissions = async () => ({}), requestPermissions = async () => ({});`);
const bundle = await rolldown({
  input: join(dir, 'entry.ts'),
  platform: 'node',
  logLevel: 'silent',
  resolve: { alias: { react: join(dir, 'react.mjs'), '@tauri-apps/api/core': join(dir, 'tauri.mjs') } },
  moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl' },
  transform: { define: { 'import.meta.env.DEV': 'false' } },
});
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
// And its own storage: two copies on one Mac don't share it.
writeFileSync(join(dir, 'app.mjs'), `const localStorage = globalThis.localStorage;\n${output[0].code}`);

const none = () => {};
const el = () => ({ style: { setProperty: none }, dataset: {}, classList: { add: none, remove: none, toggle: none }, setAttribute: none, appendChild: none, addEventListener: none, querySelector: () => null, querySelectorAll: () => [] });
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: none,
  removeEventListener: none,
  matchMedia: () => ({ matches: false, addEventListener: none }),
  Notification: { permission: 'denied', requestPermission: async () => 'denied' },
  location: { search: '', href: 'http://x/', hash: '' },
  document: { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, hidden: false, hasFocus: () => true },
});
globalThis.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } }, invoke: (c, a) => globalThis.leadAppInvoke(c, a), transformCallback: none };

/** Wait for `what` to come true, however long the machine takes over it. */
export async function until(what) {
  for (let i = 0; i < 1_000 && !what(); i++) await new Promise((r) => after(r, 5));
  if (!what()) throw new Error(`it never happened: ${what}`);
}

/** Let everything already under way finish. */
export const settled = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};

// The app's waits of a second or more run on the clock a test moves
// (`later`), so nothing here hangs on how busy the machine is; its polls
// only run when a test sets something, which the app looks at too.
const { setTimeout: after, clearTimeout: stop } = globalThis;
let waits = new Set();
let polls = null;
globalThis.setInterval = (f) => (polls?.push(f), 0);
globalThis.setTimeout = (f, ms, ...a) => {
  if (!(ms >= 1_000)) return after(f, ms, ...a);
  const w = { due: Date.now() + ms, run: () => f(...a), unref: () => w };
  waits.add(w);
  return w;
};
globalThis.clearTimeout = (t) => (t && waits.delete(t)) || stop(t);

/** The lead's machine's server as an app sees it (src-tauri/src/lead_hand/):
 *  its switch, what the apps said, and whether its rules were heard from. */
export function pcServe({ on = true, old = false } = {}) {
  const s = { on, old, notes: new Map(), holds: [], beat: null };
  s.answer = (cmd, args, app) => {
    if (s.old) throw new Error(`${cmd} is not available on the web yet.`);
    if (app.away) throw new Error(app.away);
    if (cmd === 'lead_hand_note') return void s.notes.set(args.note.client, { ...structuredClone(args.note), at: Date.now() });
    if (cmd === 'lead_hand_notes') return { on: s.on, name: 'pc', notes: structuredClone([...s.notes.values()]), holds: s.holds };
    if (cmd === 'lead_hand_beat') return void (s.beat = { at: Date.now(), ...structuredClone(args.beat) });
    if (cmd === 'lead_hand_set') s.on = args.on;
    const running = !!s.beat && Math.abs(Date.now() - s.beat.at) < 30_000;
    return { name: 'pc', on: s.on, running, leads: s.beat?.leads.map((l) => l.id) ?? [], levels: Object.fromEntries((s.beat?.leads ?? []).map((l) => [l.id, l.level])), since: null, seen: s.beat?.at ?? null, why: null };
  };
  return s;
}

const realNow = Date.now;
let runs = 0;
export const HEAD = 'a'.repeat(40);

/** The app started afresh with one project, its lead `L` at `level`, and
 *  `storage` from the run before. `github(cmd, args)` answers the gh_
 *  commands; `turns` the logs of threads other than the lead's. `records` is
 *  the lead's machine's disk, as another run or copy left it; `beside`, a copy
 *  of the app that's open at the same time, whose lead and clock this one
 *  shares. `serve`, the lead's machine's server (`pcServe`): with it an app
 *  tells it of its leads and asks whether it acts; `hand` starts the server's
 *  own copy of the rules instead of an app. `dispatch` runs its Dispatch.
 *  `review` runs its check before done, `failed` its passing on of failed reviews, and `queue` its queues and its watch
 *  for usage limits; `subagents` its watch on those still out; `machine(cmd, args, app)` answers a
 *  command first, unless it gives undefined. */
export async function start({ hand = false, dispatch = false, review = false, failed = false, queue = false, subagents = false, machine = () => undefined, level = 4, storage = new Map(), acted = true, agents = {}, worktrees = {}, prs = {}, git = {}, github = () => null, turns = () => null, state = {}, daemon = () => null, records = null, leadId = 'L', beside = null, serve = beside?.serve ?? null } = {}) {
  const clock = beside?.clock ?? { ahead: 0 };
  if (!beside) waits = new Set();
  Date.now = () => realNow() + clock.ahead;
  records ??= beside?.records ?? new Map(acted ? [['L', { rev: 1, record: { holder: null, acted: { n: 0, at: 1 }, since: 0, doing: null, held: [], batches: [], sending: [], told: [], asks: [], answered: [], answering: [] } }]] : []);
  globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
  if (acted && !storage.has('observatory.leadActions')) storage.set('observatory.leadActions', JSON.stringify({ acted: { L: 0 }, actedAt: { L: 1 } }));
  let m;
  const log = beside?.log ?? [{ n: 0, kind: 'you', text: 'You are the lead', at: 1 }];
  const sent = [];
  const app = { storage, log, sent, gate: null, github, records, clock, serve, every: [], dead: false, away: null, onRecord: null };
  globalThis.leadAppInvoke = async (cmd, args) => {
    if (app.dead) return new Promise(() => {});
    const own = machine(cmd, args, app);
    if (own !== undefined) return own;
    // The lead's machine's disk (lead_record.rs).
    if (cmd === 'lead_record_read' || cmd === 'lead_record_write') {
      if (app.away) throw new Error(app.away);
      const at = structuredClone(records.get(args.lead) ?? { rev: 0, record: null });
      await app.onRecord?.(cmd, args);
      if (cmd === 'lead_record_read') return { ...at, now: Date.now() };
      if ((records.get(args.lead)?.rev ?? 0) !== args.rev) return false;
      records.set(args.lead, { rev: args.rev + 1, record: structuredClone(args.record) });
      return true;
    }
    if (cmd === 'thread_transcript') {
      const entries = args.session.startsWith('lead') ? structuredClone(log) : (turns(cmd, args) ?? []);
      if (args.session.startsWith('lead') && app.gate) await app.gate;
      return { entries, dropped: 0, turnEndedAt: null };
    }
    if (cmd === 'thread_turn') return turns(cmd, args);
    if (cmd === 'read_settings') return {};
    if (cmd === 'local_branches') return [];
    if (cmd === 'read_desktop_prefs') return hand ? {} : (m?.getState().prefs ?? {});
    if (cmd.startsWith('lead_hand_')) return serve?.answer(cmd, args, app) ?? null;
    // Its machine reads the thread's screen for a limit's menu (limitMenu.ts).
    if (cmd === 'open_limit_menu') return app.limitMenu?.(args) ?? { state: 'none' };
    sent.push([cmd, args]);
    if (app.refuse?.(cmd, args)) throw new Error('it did not go');
    // The daemon answers each request, as it does.
    const id = cmd === 'send' && Object.values(args.request ?? {})[0]?.req_id;
    if (id) {
      const said = daemon(Object.keys(args.request)[0]);
      setTimeout(() => m.handle(said instanceof Error ? { Error: { req_id: id, message: said.message } } : { Ack: { req_id: id, created: said } }), 0);
    }
    if (cmd.startsWith('gh_') || cmd === 'cleanup_check') return app.github(cmd, args);
    return null;
  };
  globalThis.leadAppInvoke.harness = true;
  if (hand) globalThis.observatoryHand = true;
  m = await import(`${pathToFileURL(join(dir, 'app.mjs')).href}?run=${runs++}`);
  delete globalThis.observatoryHand;
  const lead = { id: 'L', name: 'Lead shop', worktree_id: 'w0', kind: 'claude', session_id: 'lead', status: 'running', status_changed_at: 1, archived: false, alive: true, unseen: false, recent_prompts: [] };
  const main = { id: 'w0', project_id: 'p', path: '/r', branch: 'main', is_main: true };
  m.setState({ loaded: true, link: { state: 'connected' }, projects: { p: { id: 'p', name: 'shop', repo_path: '/r' } }, worktrees: { w0: main, ...worktrees }, agents: { L: lead, ...agents }, prs, git, ...state });
  m.notePrefsIn();
  // A server's copy has its cards from what the apps told it.
  polls = app.every;
  if (hand) await m.startHand();
  else m.saveCard('p', { lead: { agentId: leadId, model: 'x', notes: '', level, startedAt: 1 } });
  if (serve && !hand) {
    m.useHandNotes();
    await m.tellHands();
  }
  if (dispatch) m.useBatchRunner();
  if (review) m.useReviewRunner();
  if (failed) m.useReviewFailedRunner();
  if (queue) {
    m.useQueueRunner();
    m.useLimitWatch();
  }
  if (subagents) m.useAgentsOutWatch();
  m.useLeadCallRunner();
  m.useLeadRunner();
  await settled();
  polls = null;
  const put = (id, patch) => m.setState((s) => ({ agents: { ...s.agents, [id]: { ...s.agents[id], ...patch } } }));
  const time = beside?.time ?? { t: 100 };
  return Object.assign(app, {
    m,
    put,
    time,
    /** Force-quit, or frozen for good: nothing it asked for is answered, and it does nothing more. */
    dies: () => void (app.dead = true),
    /** What's on the lead's machine's disk for it. */
    record: () => records.get('L')?.record,
    /** Move the clock on, and let the app look. */
    later: async (ms) => {
      const end = Date.now() + ms;
      for (;;) {
        const next = [...waits].filter((w) => w.due <= end).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        waits.delete(next);
        clock.ahead += Math.max(0, next.due - Date.now());
        next.run();
        await settled();
      }
      clock.ahead += Math.max(0, end - Date.now());
      // What it does every few seconds, where a test has a server or Dispatch.
      if (!app.dead && (serve || dispatch || review || failed || queue || subagents)) for (const f of app.every) f();
      await settled();
      m.setState({});
      await settled();
    },
    /** The lead says something, or is told something, in its log. */
    says: (text) => void log.push({ n: log.length, kind: 'claude', text, at: (time.t += 10) }),
    told: (text) => void log.push({ n: log.length, kind: 'you', text, at: (time.t += 10) }),
    works: () => put('L', { status: 'running', status_changed_at: ++time.t }),
    rests: async () => {
      put('L', { status: 'finished', status_changed_at: ++time.t });
      await settled();
    },
    /** The commands of one kind that went, by name. */
    went: (cmd) => sent.filter(([c]) => c === cmd).map(([, a]) => a),
    /** Every daemon request of one kind that went. */
    asked: (what) => sent.filter(([c, a]) => c === 'send' && a.request?.[what]).map(([, a]) => a.request[what]),
    /** What the lead did and was told, and what waits in its queue or is held. */
    did: () => m.deskRecord('L').did.map((d) => d.line),
    stops: () => void log.push({ n: log.length, kind: 'stopped', text: '', at: (time.t += 10) }),
    toLead: () => [...(m.getState().queue.L ?? []).map((q) => q.text), ...sent.filter(([c, a]) => (c === 'send' || c === 'send_input') && JSON.stringify(a).includes('[observatory]')).map(([, a]) => JSON.stringify(a)), ...m.deskRecord('L').held].join('\n'),
  });
}
