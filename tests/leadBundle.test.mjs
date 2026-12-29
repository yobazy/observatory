// The lead rules as `observatory serve` runs them: the real bundle, in its own
// Node, over the line to a stand-in serve. The other tests run the same
// sources with the test's own page around them, so they can't see what
// bundling changes (scripts/build-leads.mjs, src/headless/).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { buildLeads } from '../scripts/build-leads.mjs';

const L = 'lead1';
const agent = { id: L, worktree_id: 'w', name: 'Lead p', kind: 'claude', status: 'finished', archived: false, archived_at: 0, alive: true, unseen: false, session_id: 's1', claude_session_id: 's1', status_changed_at: 1000, model: null, effort: null, recent_prompts: [] };
const card = { description: '', skills: [], skillNotes: {}, taskKinds: [], policy: 'isolated', concurrency: 3, isHome: false, homeFolder: null, schedulingInstruction: '', pushAfterTurn: false, lead: { agentId: L, model: 'x', notes: '', level: 3, startedAt: 1 } };

/** The bundle, running against a serve that says its rules are acting for L.
 *  `more`: what else the apps told it and nebula lists, and more answers. */
async function rules(t, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lead-bundle-'));
  writeFileSync(join(dir, 'rules.mjs'), await buildLeads());
  const child = spawn(process.execPath, [join(dir, 'rules.mjs'), join(dir, 'rules.storage')], { stdio: ['pipe', 'pipe', 'pipe'] });
  // What it asked last may still be on its way here: no answer goes to one that's gone.
  let over = false;
  t.after(async () => {
    over = true;
    const gone = once(child, 'close');
    child.kill();
    await gone;
    rmSync(dir, { recursive: true, force: true });
  });
  const seen = { cmds: [], requests: [], typed: [], err: '' };
  child.stderr.on('data', (d) => (seen.err += d));
  const put = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  const event = (payload) => put({ event: 'nebula://event', payload });
  const records = new Map();
  let turn = { number: 1, prompt: 'hi', said: 'Ready.', saidEnd: 'Ready.', started: 900, last: 1000, dropped: 0, interrupted: false, more: false };
  const said = [{ at: 900, kind: 'you', n: 0, steps: [], text: 'hi' }, { at: 1000, kind: 'claude', n: 1, steps: [], text: 'Ready.' }];
  const answers = {
    read_desktop_prefs: () => ({}),
    lead_hand_notes: () => ({ on: more.on?.() ?? true, name: 'pc', holds: [], notes: [{ client: 'mac', at: Date.now(), leads: [{ projectId: 'p', at: 1, card: { ...card, ...more.card } }], prefs: more.prefs ?? {}, prefsAt: 1, levelAt: { [L]: 1 } }] }),
    lead_hand_state: () => ({ name: 'pc', on: true, running: true, leads: [L], levels: { [L]: 3 }, since: 1, seen: Date.now(), why: null }),
    lead_hand_beat: () => null,
    connect: () => {
      put({ event: 'nebula://link', payload: { state: 'connected', daemon_pid: 1 } });
      event({ Snapshot: { projects: [{ id: 'p', name: 'p', repo_path: '/tmp/none', sort_order: 0 }], worktrees: [{ id: 'w', project_id: 'p', path: '/tmp/none', branch: 'main', is_main: true, sort_order: 0 }, ...(more.worktrees ?? [])], agents: [agent, ...(more.agents ?? [])], terminals: [] } });
      return 1;
    },
    thread_turn: () => turn,
    thread_transcript: () => ({ entries: said, dropped: 0, turnEndedAt: said.at(-1).at * 1000 }),
    lead_record_read: ({ lead }) => ({ now: Date.now(), ...(records.get(lead) ?? { rev: 0, record: null }) }),
    lead_record_write: ({ lead, rev, record }) => {
      if ((records.get(lead)?.rev ?? 0) !== rev) return false;
      records.set(lead, { rev: rev + 1, record });
      return true;
    },
    local_branches: () => ['main'],
    read_settings: () => ({}),
    // Its machine sees no usage limit's menu on the lead's screen.
    open_limit_menu: () => ({ state: 'none' }),
    status_hook_events: () => ({ events: [], offset: 0 }),
    send_input: (a) => void seen.typed.push(JSON.stringify(a)),
    send: ({ request }) => {
      seen.requests.push(request);
      const kind = Object.keys(request)[0];
      // As nebula does for a thread with no terminal of its own.
      if (kind === 'TailOutput') event({ OutputTail: { req_id: request[kind].req_id, session: request[kind].session, tail: null } });
      else if (request[kind].req_id) event({ Error: { req_id: request[kind].req_id, message: 'stand-in' } });
      return null;
    },
    ...more.answers,
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (over) return;
    const { id, cmd, args } = JSON.parse(line);
    seen.cmds.push(cmd);
    put(answers[cmd] ? { id, ok: answers[cmd](args) } : { id, err: `${cmd} is not available on the web yet.` });
  });
  const until = async (what, f, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (f()) return;
    assert.fail(`${what}: ${JSON.stringify([...records.values()].map((x) => x.record)).slice(0, 600)}; asked ${[...new Set(seen.cmds)].join(' ')}\n${seen.err}`);
  };
  const says = (text, at) => {
    turn = { ...turn, number: turn.number + 1, prompt: 'please', said: text, saidEnd: text, started: at, last: at + 1 };
    said.push({ at, kind: 'you', n: said.length, steps: [], text: 'please' }, { at: at + 1, kind: 'claude', n: said.length + 1, steps: [], text });
    event({ StatusChanged: { agent: L, status: 'running', changed_at: at * 1000, unseen: false } });
    event({ StatusChanged: { agent: L, status: 'finished', changed_at: (at + 1) * 1000, unseen: true } });
  };
  return { seen, until, says, records, event };
}

test("the bundled rules act for a lead, and don't step aside for themselves once their serve says it's acting", async (t) => {
  const r = await rules(t);
  await r.until('it never took the lead', () => r.records.get(L)?.record.holder);
  // Past its first looks: by now an app would have heard that the serve acts.
  await new Promise((f) => setTimeout(f, 1500));
  r.says('On it.\nSTART cart-fix: Fix the cart total', Math.floor(Date.now() / 1000));
  await r.until('the START was never carried out', () => r.seen.requests.some((q) => q.CreateWorktree?.branch === 'cart-fix'));
  assert.ok(!r.seen.cmds.includes('lead_hand_state'), 'it asked who acts, as only an app does');
  assert.equal(r.seen.requests.filter((q) => q.CreateWorktree).length, 1);
});

test("the bundled rules wake a lead for good news once its wait is over, with no app open", async (t) => {
  const r = await rules(t);
  await r.until('it never took the lead', () => r.records.get(L)?.record.holder);
  // Good news an app held a moment ago, whose two minutes are up.
  const line = '[observatory] CI passed #12: agent-1 on cart-fix (agent a1) https://github.com/acme/shop/pull/12';
  const was = r.records.get(L);
  r.records.set(L, { rev: was.rev + 1, record: { ...was.record, held: [line], wake: Date.now() - 1000, waking: [line] } });
  await r.until('the lead was never woken', () => r.seen.typed.some((x) => x.includes('CI passed #12')));
  await r.until('what was held stayed held', () => r.records.get(L).record.held.length === 0 && r.records.get(L).record.wake === undefined);
  assert.equal(r.seen.typed.filter((x) => x.includes('CI passed #12')).length, 1);
});

test("the bundled rules check a finished thread in a lead's project themselves, once, by what the apps told them, and not while switched off", async (t) => {
  const B = 'b1';
  const builder = { ...agent, id: B, worktree_id: 'wb', name: 'Fix', session_id: 's2', claude_session_id: 's2', status: 'running', recent_prompts: [{ text: 'Fix the cart total', submitted_at: Math.floor(Date.now() / 1000) }] };
  const git = { branch: 'fix', head: 'h1', upstream: null, upstreamGone: false, ahead: 0, behind: 0, staged: 0, unstaged: 1, untracked: 0, conflicted: 0, insertions: 1, deletions: 0, baseAhead: 0, lastCommit: null };
  const disk = new Map();
  const ran = [];
  let on = true;
  const mine = (a) => disk.get(a.agent)?.record?.doing?.copy === a.claim;
  const r = await rules(t, {
    on: () => on,
    prefs: { reviewOn: true, reviewCommand: 'stand-in review' },
    card: { checks: ['npm test'] },
    worktrees: [{ id: 'wb', project_id: 'p', path: '/tmp/none-fix', branch: 'fix', is_main: false, sort_order: 1 }],
    agents: [builder],
    answers: {
      git_status: ({ path }) => (path === '/tmp/none-fix' ? git : null),
      git_diff: () => ({ files: [], truncated: false }),
      review_state: ({ agent: a }) => `h1|fix|01|${a}`,
      review_record_read: ({ agent: a }) => ({ now: Date.now(), ...(disk.get(a) ?? { rev: 0, record: null }) }),
      review_record_write: ({ agent: a, rev, record }) => (disk.get(a)?.rev ?? 0) === rev && !!disk.set(a, { rev: rev + 1, record }),
      review_records: () => ({ now: Date.now(), records: [] }),
      run_checks: (a) => (ran.push(['run_checks', a.agent, a.checks, a.on, mine(a)]), a.checks.map((command) => ({ command, code: 0, output: 'ok' }))),
      review_task: (a) => (ran.push(['review_task', a.agent, a.command, a.on, mine(a)]), '{"pass":true,"failures":[]}'),
    },
  });
  await r.until('it never took the lead', () => r.records.get(L)?.record.holder);
  const ends = (at) => {
    r.event({ StatusChanged: { agent: B, status: 'running', changed_at: at - 1000, unseen: false } });
    r.event({ StatusChanged: { agent: B, status: 'finished', changed_at: at, unseen: true } });
  };
  // Asked twice more, it has acted on the first answer.
  const heard = async () => {
    const asked = () => r.seen.cmds.filter((c) => c === 'lead_hand_notes').length;
    const was = asked();
    await r.until('it never asked if the rules are on', () => asked() >= was + 2);
  };
  // Switched off: the turn's end is seen, and nothing is started for it.
  on = false;
  await heard();
  ends(Date.now());
  await new Promise((f) => setTimeout(f, 33_000));
  assert.deepEqual([ran, disk.size], [[], 0]);
  on = true;
  await heard();
  ends(Date.now());
  await r.until('the thread was never checked', () => disk.get(B)?.record.settled, 120_000);
  assert.deepEqual(ran, [
    ['run_checks', B, ['npm test'], true, true],
    ['review_task', B, 'stand-in review', true, true],
  ]);
  const { rec, doing } = disk.get(B).record;
  assert.deepEqual([rec.state, doing, r.seen.err], ['passed', undefined, '']);
});
