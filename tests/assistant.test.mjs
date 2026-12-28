import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { askedOf, assistantPlace, assistantTasks, contextMachines, leadAsksOf, desktopAssistant, findAssistant, startedIn, systemRows, withAssistant, withSystemRows } from '../src/nebula/assistant.ts';
import { tasksAcross } from '../src/nebula/taskStates.ts';
import { waitingFrom } from '../src/nebula/waiting.ts';
import { agent, project, worktree } from './hubFixtures.mjs';

const FOLDER = '/home/me/.local/share/observatory/assistant';
const S = 1_000_000; // Unix seconds

function world(agents, more = {}) {
  return {
    projects: { g: project('g', 'garden'), t: project('t', 'tools'), a: { id: 'a', name: 'Assistant', repo_path: FOLDER, sort_order: 2 } },
    worktrees: { wg: worktree('wg', 'g'), wf: worktree('wf', 'g', 'fix-login'), wa: worktree('wa', 'a'), ...more },
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
  };
}

describe('the assistant on the phone', () => {
  it("is the orchestrator thread in its folder, on the machine whose serve has it on", () => {
    const pc = world([agent('a1', 'wa', { name: 'Old', status_changed_at: 9 }), agent('a2', 'wa', { name: 'Assistant', role: 'orchestrator', status_changed_at: 1 }), agent('a3', 'wg', { name: 'Assistant', role: 'orchestrator' })]);
    const mac = world([agent('m1', 'wa', { name: 'Assistant', role: 'orchestrator' })]);
    const pick = findAssistant([
      { hostId: 'mac', world: mac, on: false },
      { hostId: 'pc', world: pc, on: true },
    ]);
    assert.deepEqual([pick.hostId, pick.agent.id, pick.project.id], ['pc', 'a2', 'a']);
    // Archived, it isn't one; none on: whichever has one.
    pc.agents.a2.archived = true;
    assert.equal(findAssistant([{ hostId: 'pc', world: pc }]).agent.id, 'a1');
    assert.equal(findAssistant([{ hostId: 'pc', world: world([]) }]), null);
  });

  it('the desktop asks the one on its home machine, and none while that is out of reach', () => {
    const mac = world([agent('m1', 'wa', { name: 'Assistant', role: 'orchestrator' })]);
    const there = (rows) => Object.fromEntries(Object.entries(rows).map(([id, r]) => [`pc-${id}`, { ...r, id: `pc-${id}`, ...(r.project_id ? { project_id: `pc-${r.project_id}` } : {}), ...(r.worktree_id ? { worktree_id: `pc-${r.worktree_id}` } : {}) }]));
    const pc = world([agent('a2', 'wa', { name: 'Assistant', role: 'orchestrator' })]);
    const joined = {
      projects: { ...mac.projects, ...there(pc.projects) },
      worktrees: { ...mac.worktrees, ...there(pc.worktrees) },
      agents: { ...mac.agents, ...there(pc.agents) },
    };
    joined.machineOf = Object.fromEntries(Object.values(joined).flatMap((rows) => Object.keys(rows).filter((id) => id.startsWith('pc-')).map((id) => [id, 'pc'])));
    const ask = (home, pcUp, { w = joined, on } = {}) => {
      const got = desktopAssistant(w, { on, home, up: () => pcUp });
      return got && [got.agent.id, got.machine];
    };
    assert.deepEqual(ask('pc', true), ['pc-a2', 'pc']);
    assert.equal(ask('pc', false), null);
    // This app may call its home by another name: still the other machine's.
    assert.deepEqual(ask('linux', true), ['pc-a2', 'pc']);
    assert.equal(ask('linux', false), null);
    // Turned on here, or the only one there is: this machine's.
    assert.deepEqual(ask('Mac', true, { on: true }), ['m1', null]);
    assert.deepEqual(ask(undefined, false, { w: { ...pc, machineOf: {} } }), ['a2', null]);
  });

  it('says where it is: away while its machine is out of reach, off when turned off, with nothing left over answering', () => {
    const mac = world([agent('m1', 'wa', { name: 'Assistant' })]);
    const at = (o) => assistantPlace({ ...mac, machineOf: {} }, { up: () => false, machines: ['pc'], ...o });
    // Nothing of pc's is here to know it by, as after opening the app without it.
    assert.deepEqual(at({ on: false, home: 'pc' }), { state: 'away', agent: null, machine: 'pc' });
    // Known here by another name than its home's.
    assert.deepEqual(at({ on: false, home: 'linux' }), { state: 'away', agent: null, machine: 'pc' });
    assert.equal(at({ on: false }).state, 'off');
    assert.equal(at({ on: true }).agent.id, 'm1');
    assert.equal(assistantPlace({ projects: {}, worktrees: {}, agents: {}, machineOf: {} }, { up: () => true, home: 'pc', machines: ['pc'] }).state, 'none');
  });

  it('is never listed as a task, unless it was turned off and left behind', () => {
    const w = world([agent('m1', 'wa'), agent('t1', 'wg')]);
    assert.deepEqual([...withAssistant(new Set(['L']), w)], ['L', 'm1']);
    assert.deepEqual([...withAssistant(new Set(), { ...w, prefs: { assistantOn: false } })], []);
    assert.deepEqual([...withAssistant(new Set(), { ...w, prefs: { assistantOn: false, assistantHome: 'pc' } })], ['m1']);
  });

  it('reads the tasks a reply says it started, outside code', () => {
    assert.deepEqual(startedIn('On it.\nStarted `fix-login` in garden.\n```\nStarted nope in x.\n```\n- Started docs-pass in My Site'), [
      { branch: 'fix-login', project: 'garden' },
      { branch: 'docs-pass', project: 'My Site' },
    ]);
    // With what it runs on after it.
    assert.deepEqual(startedIn('Started a in Books, with Friends.\nStarted b in garden on Codex.\nStarted c in garden, at low effort.').map((s) => s.project), ['Books, with Friends', 'garden', 'garden']);
    assert.deepEqual(startedIn('Started `fix-login` in garden, on Codex gpt-6.3 at medium effort.\nStarted a in Notes on Rust.'), [
      { branch: 'fix-login', project: 'garden' },
      { branch: 'a', project: 'Notes on Rust' },
    ]);
    assert.deepEqual(startedIn('I started looking in garden.'), []);
  });

  it('puts a named task under its reply with its thread, and says when it finishes or needs you', () => {
    const entries = [
      { n: 0, kind: 'you', text: 'fix the login redirect in garden', at: S },
      { n: 1, kind: 'claude', text: 'On it: a task in garden.\nStarted fix-login in garden.', at: S + 5 },
      { n: 2, kind: 'claude', text: 'Started later-thing in nowhere.', at: S + 9 },
    ];
    const fix = agent('agent-12', 'wf', { name: 'Fix the login redirect', status: 'running', status_changed_at: (S + 6) * 1000 });
    const w = world([fix]);
    const now = (S + 60) * 1000;
    const tasks = assistantTasks(entries, w, now);
    assert.deepEqual(
      tasks.map((t) => t.task),
      [
        { taskId: 'garden\nfix-login#1', branch: 'fix-login · garden', at: (S + 5) * 1000, n: 1, replyAt: S + 5, label: 'running', checks: null, agentId: 'agent-12' },
        { taskId: 'nowhere\nlater-thing#2', branch: 'later-thing · nowhere', at: (S + 9) * 1000, n: 2, replyAt: S + 9, label: 'failed', checks: null },
      ],
    );
    // Working: no row yet.
    assert.deepEqual(systemRows(tasks), []);

    // It waits on you, then it finishes.
    w.agents['agent-12'] = { ...fix, status: 'needs_feedback', status_changed_at: (S + 30) * 1000 };
    assert.deepEqual(systemRows(assistantTasks(entries, w, now)), [{ kind: 'event', key: 'sys:agent-12:needs_feedback', text: '● Fix the login redirect needs you · garden', at: S + 30, thread: 'agent-12' }]);
    w.agents['agent-12'] = { ...fix, status: 'finished', status_changed_at: (S + 40) * 1000 };
    const rows = systemRows(assistantTasks(entries, w, now));
    assert.deepEqual(rows, [{ kind: 'event', key: 'sys:agent-12:finished', text: '✓ Fix the login redirect finished · garden', at: S + 40, thread: 'agent-12' }]);

    // In the chat, by time: after the reply before it, before what came later.
    const items = [
      { kind: 'me', key: 'm0', text: 'fix it', at: S },
      { kind: 'pet', key: 'p1', n: 1, text: 'On it', at: S + 5 },
      { kind: 'me', key: 'm2', text: 'thanks', at: S + 50 },
    ];
    assert.deepEqual(
      withSystemRows(items, rows).map((x) => x.key),
      ['m0', 'p1', 'sys:agent-12:finished', 'm2'],
    );
  });

  it('says a task merged, not closed, once its branch has', () => {
    const entries = [{ n: 1, kind: 'claude', text: 'Started fix-login in garden, on Codex gpt-6.3 at medium effort.', at: S }];
    const w = world([agent('agent-12', 'wf', { status: 'finished', archived: true, status_changed_at: (S + 6) * 1000 })]);
    const now = (S + 90) * 1000;
    const label = (prOf) => assistantTasks(entries, w, now, prOf)[0].task.label;
    assert.equal(label(() => ({ number: 12, state: 'merged' })), 'merged');
    assert.equal(label(() => ({ number: 12, state: 'open' })), 'PR #12');
    assert.equal(label(() => null), 'closed');
  });

  it("doesn't say a task finished when its thread finished before it was started", () => {
    const entries = [{ n: 1, kind: 'claude', text: 'Started fix-login in garden.', at: S + 100 }];
    const old = agent('agent-3', 'wf', { name: 'Older', status: 'finished', status_changed_at: (S + 50) * 1000 });
    assert.deepEqual(systemRows(assistantTasks(entries, world([old]), (S + 200) * 1000)), []);
  });

  it('tells its home every other machine, its projects and threads by state, but not its own folder', () => {
    const pcW = world([agent('a2', 'wa', { name: 'Assistant', role: 'orchestrator', status: 'running' })]);
    const macW = world([
      agent('x1', 'wg', { name: 'Sync config', status: 'needs_feedback' }),
      agent('x2', 'wf', { name: 'Docs pass', status: 'running' }),
      agent('x3', 'wg', { name: 'Release notes', status: 'finished', unseen: true }),
      agent('x4', 'wg', { name: 'Old', status: 'finished', archived: true, archived_at: 99 }),
    ]);
    const machines = [
      { hostId: 'pc', name: 'pc', world: pcW },
      { hostId: 'mac', name: 'mac', world: macW },
    ];
    const tasks = tasksAcross({ machines, decisions: [], now: 1000 });
    const asks = new Map([['mac/x1', 'Ship today?'], ['mac/x2', 'Which one?']]);
    assert.deepEqual(contextMachines(machines, tasks, 'pc', 5, asks), [
      {
        name: 'mac',
        seenAt: 5,
        projects: [
          {
            name: 'garden',
            path: '/r/garden',
            threads: [
              { name: 'Sync config', state: 'waiting', branch: null, since: 1000, asks: 'Ship today?' },
              // Working again: what it asked is behind it.
              { name: 'Docs pass', state: 'working', branch: 'fix-login', since: 1000 },
              { name: 'Release notes', state: 'ready', branch: null, since: 1000 },
            ],
          },
          { name: 'tools', path: '/r/tools', threads: [] },
        ],
      },
    ]);
  });
});

describe("a lead with something open, for the assistant", () => {
  it("is a line of its project's, first and waiting, with its questions' choices", () => {
    const machines = [{ hostId: 'mac', name: 'mac', world: world([]) }];
    const asks = leadAsksOf([
      { text: 'Keep retrying?', options: [{ letter: 'A', label: 'Keep' }, { letter: 'B', label: 'Stop' }] },
      { text: 'How formal?', options: [] },
    ]);
    assert.equal(asks, 'Keep retrying? A Keep · B Stop; How formal?');
    const leads = [{ hostId: 'mac', projectId: 'g', since: 9, asks }, { hostId: 'pc', projectId: 'g', since: 9, asks: 'not this one' }, { hostId: 'mac', projectId: 't', top: true, since: 8, asks: 'Which first?' }];
    const [mac] = contextMachines(machines, [], 'pc', 5, new Map(), leads);
    assert.deepEqual(mac.projects[0].threads, [{ name: "garden's lead", state: 'waiting', branch: null, since: 9, lead: true, asks }]);
    assert.deepEqual(mac.projects[1].threads.map((t) => t.name), ['All projects lead']);
  });
});

describe('what a thread asks, for the assistant', () => {
  const reply = (text) => askedOf(waitingFrom(agent('a1', 'wg', { status: 'finished' }), [{ n: 1, kind: 'claude', text }]));

  it("is its card's questions with their choices on one line, or its note", () => {
    assert.equal(
      reply('**Built**\n\n**Needs you**\n1. **Ship today?**  A today · B Monday\n2. Keep the old page?  A yes · B no\n\n🟠 Keep open: waiting on 1 and 2'),
      'Ship today? A today · B Monday; Keep the old page? A yes · B no',
    );
    assert.equal(reply('**Built**\n\n**Needs you**\nTurn on `Remote Login`.\n\n🟠 Keep open: waiting on you'), 'Turn on Remote Login.');
  });

  it('is left out for a prompt in its terminal, whose card is an older one', () => {
    const w = waitingFrom(agent('a1', 'wg', { status: 'needs_feedback' }), [{ n: 1, kind: 'claude', text: '**Needs you**\n1. Ship today?  A today · B Monday' }]);
    assert.equal(w.card.asks.length, 1);
    assert.equal(askedOf(w), '');
  });
});

describe("the assistant's chat", () => {
  it('shows your first message, which a lead would have had as its starting prompt', async () => {
    const { chatItems } = await import('../src/nebula/projectChat.ts');
    const entries = [
      { n: 0, kind: 'you', text: "what's waiting on me?", at: S },
      { n: 1, kind: 'claude', text: 'Sync config: that waits on you.', at: S + 2 },
    ];
    assert.deepEqual(chatItems(entries, { leadId: 'a2', noOpening: true }).map((x) => x.kind), ['me', 'pet']);
    assert.deepEqual(chatItems(entries, { leadId: 'a2' }).map((x) => x.kind), ['pet']);
  });
});
