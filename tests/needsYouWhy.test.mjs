import test from 'node:test';
import assert from 'node:assert/strict';
import { readCard } from '../src/nebula/replycard.ts';

test('Given a Needs you item written as "action — reason", then the reason splits off; without one, nothing does', async () => {
  const { splitReason } = await import('../src/nebula/needsYouWhy.ts');
  assert.deepEqual(splitReason('Sign in on pc — needs a real terminal'), { action: 'Sign in on pc', reason: 'needs a real terminal' });
  assert.deepEqual(splitReason('Pick a name – your call'), { action: 'Pick a name', reason: 'your call' });
  assert.deepEqual(splitReason('Approve the Gmail scope - only you can grant it'), { action: 'Approve the Gmail scope', reason: 'only you can grant it' });
  assert.deepEqual(splitReason('Merge #12 because CI only runs for you'), { action: 'Merge #12', reason: 'because CI only runs for you' });
  // The first dash splits; one inside code or bold doesn't.
  assert.deepEqual(splitReason('Run `git log - x` — it reads your keychain'), { action: 'Run `git log - x`', reason: 'it reads your keychain' });
  assert.deepEqual(splitReason('**Sign in — now** — the token expired'), { action: '**Sign in — now**', reason: 'the token expired' });
  // Nor one inside a link or italics.
  assert.deepEqual(splitReason('Read [setup — part 2](https://x.dev/a-b) — it asks for your login'), {
    action: 'Read [setup — part 2](https://x.dev/a-b)',
    reason: 'it asks for your login',
  });
  assert.deepEqual(splitReason('*Restart — now* - it holds the old binary'), { action: '*Restart — now*', reason: 'it holds the old binary' });
  for (const plain of ['Ship today?', 'Re-run the check-in', '— nothing', 'Look at it —', 'one\ntwo — x'])
    assert.equal(splitReason(plain), null, plain);
});

test("Given a card's Needs you, then each item's reason is marked muted, in decisions and in the note, and other lines stay", async () => {
  const { markReasons, withReason } = await import('../src/nebula/needsYouWhy.ts');
  assert.equal(withReason('Sign in on pc — needs a real terminal'), 'Sign in on pc <span class="rd-why">— needs a real terminal</span>');
  assert.equal(withReason('Merge it because CI only runs for you'), 'Merge it <span class="rd-why">because CI only runs for you</span>');
  assert.equal(withReason('Ship today?'), 'Ship today?');
  const note = ['Before you go:', '- Sign in on pc — needs a real terminal', '- [ ] Check the DMG', '```sh', 'a - b', '```'].join('\n');
  assert.equal(
    markReasons(note),
    ['Before you go:', '- Sign in on pc <span class="rd-why">— needs a real terminal</span>', '- [ ] Check the DMG', '```sh', 'a - b', '```'].join('\n'),
  );
  // A one-line note is the item.
  assert.equal(markReasons('Restart the app — it holds the old binary.'), 'Restart the app <span class="rd-why">— it holds the old binary.</span>');
  // A decision keeps its options as buttons and its why as text.
  const card = readCard('**Done.**\n\n**Needs you**\n1. Pick a name — your call  A Orbit · B Lens');
  assert.equal(card.asks[0].text, 'Pick a name — your call');
  assert.deepEqual(card.asks[0].options.map((o) => o.label), ['Orbit', 'Lens']);
});

test("Every prompt the app writes for an agent asks for the why after each Needs you item", async () => {
  const { NEEDS_YOU_REASONS } = await import('../src/nebula/needsYouWhy.ts');
  const { leadPrompt } = await import('../src/nebula/lead.ts');
  const { topLeadPrompt } = await import('../src/nebula/leadAsk.ts');
  const { fixPrompt } = await import('../src/nebula/automationsFix.ts');
  const { buildStartingPrompt } = await import('../src/nebula/batch.ts');
  assert.match(NEEDS_YOU_REASONS, /dash and why only I can do it/);
  const lead = leadPrompt({ project: 'shop', path: '/code/shop', notes: 'n.md', personality: 'dry' });
  // Among the app's rules, before what's yours.
  assert.ok(lead.includes(NEEDS_YOU_REASONS) && lead.indexOf(NEEDS_YOU_REASONS) < lead.indexOf('Personality: dry'));
  assert.ok(topLeadPrompt({ path: '/Users/me', notes: 'top.md', leads: [], projects: [] }).includes(NEEDS_YOU_REASONS));
  const job = { name: 'sync', label: 'com.x.sync', health: 'failing', reason: '', schedule: 'daily', command: 'x', plistPath: '/p', logs: [], tail: [], alwaysOn: false };
  assert.ok(fixPrompt(job).includes(NEEDS_YOU_REASONS));
  const task = { text: 'Fix it', target: 'project', context: [], planCheckpoint: false };
  assert.ok(buildStartingPrompt(task, { kind: 'claude', rules: true }).includes(NEEDS_YOU_REASONS));
  // A follow-up in a chat that already has its ways doesn't get it.
  assert.ok(!buildStartingPrompt(task, { kind: 'claude' }).includes(NEEDS_YOU_REASONS));
  // Nor twice, when the brief carries it already (a moved thread's).
  const moved = { ...task, text: `Pick up from there.\n\n${NEEDS_YOU_REASONS}` };
  assert.equal(buildStartingPrompt(moved, { kind: 'claude', rules: true }).split(NEEDS_YOU_REASONS).length, 2);
});

test("Given a lead's START or a dispatched item, its new session is asked for the why; a task you typed goes as typed", async () => {
  const { NEEDS_YOU_REASONS } = await import('../src/nebula/needsYouWhy.ts');
  const { launchTask, newTaskBatch } = await import('../src/nebula/batch.ts');
  const { byLead } = await import('../src/nebula/lineage.ts');
  const sent = async (t) => {
    let prompt = null;
    await launchTask(t, {
      world: () => ({ projects: { shop: { id: 'shop', repo_path: '/code/shop' } }, worktrees: {}, agents: {}, cards: {} }),
      kind: 'claude',
      isIdle: () => true,
      queuedFor: () => 0,
      followUp: async () => {},
      enqueue: async () => {},
      createAgent: async (_wt, p) => ((prompt = p), 'new-1'),
      createWorktree: async (_p, branch) => `wt-${branch}`,
      takenBranches: async () => new Set(),
      addProject: async () => 'x',
      adoptHome: () => {},
      progress: () => {},
    });
    return prompt;
  };
  const task = (extra) => newTaskBatch({ text: 'fix the login redirect', projectId: 'shop', branch: 'login-fix', ...extra }, {}).tasks[0];
  assert.equal(await sent(task({})), 'fix the login redirect');
  assert.equal(await sent(task({ origin: byLead('lead-1') })), `fix the login redirect\n\n${NEEDS_YOU_REASONS}`);
  assert.ok((await sent({ ...task({}), sourceItemIds: ['i1'] })).endsWith(NEEDS_YOU_REASONS));
});
