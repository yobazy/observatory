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
  ALL_PROJECTS,
  callState,
  defaultPet,
  lastReply,
  foundLeads,
  leadsOf,
  leadsUnder,
  markSeenInChat,
  petOf,
  seenInChat,
  validPet,
  TOP_PET,
  QUIET,
} = await import('../src/nebula/leadChat.ts');
const { BIG_CATS, COATS } = await import('../src/vendor/pixel-pets/frames.ts');

// ---- pets ----

test('the default pet from a project name is stable and varies across names', () => {
  const names = ['storefront', 'marketing-site', 'admin-dashboard', 'mobile-app', 'billing-api', 'design-system', 'data-pipeline', 'observatory', 'career-ops', 'baz-vault'];
  for (const n of names) {
    const a = defaultPet(n);
    assert.deepEqual(defaultPet(n), a, n);
    assert.ok(COATS[a.kind].some((c) => c.id === a.coat), `${n}: ${a.kind}/${a.coat} is a real coat`);
    assert.ok(!BIG_CATS.includes(a.kind), `${n}: big cats are for the top lead`);
  }
  // Pinned, so a change to the hash (which would swap everyone's pets) shows up here.
  assert.deepEqual(defaultPet('storefront'), { kind: 'dog', coat: 'golden' });
  assert.deepEqual(defaultPet('mobile-app'), { kind: 'frog', coat: 'sandy_toad' });
  const distinct = new Set(names.map((n) => `${defaultPet(n).kind}:${defaultPet(n).coat}`));
  assert.ok(distinct.size >= 7, `ten names give ${distinct.size} pets`);
  assert.ok(new Set(names.map((n) => defaultPet(n).kind)).size >= 3, 'more than one or two kinds');
  // Case and spaces around the name don't change it.
  assert.deepEqual(defaultPet(' Storefront '), defaultPet('storefront'));
});

test("the top lead's default is a big cat", () => {
  assert.deepEqual(TOP_PET, { kind: 'jaguar', coat: 'jaguar' });
  assert.ok(BIG_CATS.includes(petOf(undefined, null).kind));
  assert.deepEqual(petOf({ agentId: 't' }, null), TOP_PET);
  // A picked pet wins, for either kind of lead.
  assert.deepEqual(petOf({ pet: { kind: 'frog', coat: 'golden' } }, null), { kind: 'frog', coat: 'golden' });
  assert.deepEqual(petOf({ pet: { kind: 'dog', coat: 'corgi' } }, 'storefront'), { kind: 'dog', coat: 'corgi' });
  // One pixel-pets can't draw falls back: a made-up kind to the default, a made-up coat to the kind's first.
  assert.deepEqual(petOf({ pet: { kind: 'dragon', coat: 'red' } }, 'storefront'), defaultPet('storefront'));
  assert.deepEqual(validPet({ kind: 'cat', coat: 'plaid' }), { kind: 'cat', coat: 'orange' });
});

// ---- calling ----

const entries = (...texts) => texts.map(([kind, text], n) => ({ n, kind, text, at: 1000 + n, steps: [] }));

test('the latest reply is the last assistant entry with text', () => {
  const t = entries(['you', 'hi'], ['claude', 'first'], ['steps', ''], ['claude', 'second'], ['claude', '  ']);
  assert.deepEqual(lastReply(t), { n: 3, text: 'second', at: 1003 });
  assert.equal(lastReply([]), null);
  assert.equal(lastReply(null), null);
});

test('the call state is right for an ASK_USER reply, an unread reply, and an opened lead', () => {
  const ask = { n: 7, text: 'Fix login finished.\nASK_USER: should a failed refresh go to /login?', at: 1 };
  const plain = { n: 7, text: 'All quiet.', at: 1 };
  // Asks you: calls with the number of questions, read or not.
  assert.deepEqual(callState({ reply: ask, unseen: false, seen: { n: 3, at: 0 } }), { calling: true, count: 1, why: 'ask' });
  assert.deepEqual(
    callState({ reply: { ...ask, text: `${ask.text}\nASK_USER: and keep returnTo?` }, unseen: true, seen: null }),
    { calling: true, count: 2, why: 'ask' },
  );
  // Unread: calls with one.
  assert.deepEqual(callState({ reply: plain, unseen: true, seen: null }), { calling: true, count: 1, why: 'unread' });
  assert.deepEqual(callState({ reply: plain, unseen: true, seen: { n: 6, at: 0 } }), { calling: true, count: 1, why: 'unread' });
  // Read and asking nothing: quiet.
  assert.deepEqual(callState({ reply: plain, unseen: false, seen: null }), QUIET);
  // Opened since that reply: quiet, even one that asks or is still unread.
  assert.deepEqual(callState({ reply: ask, unseen: true, seen: { n: 7, at: 1 } }), QUIET);
  assert.deepEqual(callState({ reply: plain, unseen: true, seen: { n: 9, at: 1 } }), QUIET);
  // No reply yet: quiet.
  assert.deepEqual(callState({ reply: null, unseen: true, seen: null }), QUIET);
});

test("opening a lead's chat is remembered by the reply's time, and never goes backwards", () => {
  assert.equal(seenInChat('lead1'), null);
  markSeenInChat('lead1', 5, 500);
  assert.deepEqual(seenInChat('lead1'), { n: 5, at: 500 });
  markSeenInChat('lead1', 3, 300);
  assert.deepEqual(seenInChat('lead1'), { n: 5, at: 500 });
});

test("Given a lead's session restarted (its entries numbered from 0 again), then a new reply calls even though its number is below the seen one", () => {
  markSeenInChat('lead2', 40, 1000);
  const seen = seenInChat('lead2');
  // The restarted session's first reply: entry 2, said later.
  const fresh = { n: 2, text: 'Back. Nothing new.', at: 2000 };
  assert.deepEqual(callState({ reply: fresh, unseen: true, seen }), { calling: true, count: 1, why: 'unread' });
  // Seen in the chat now: quiet, and the mark moved to the new session's reply.
  markSeenInChat('lead2', fresh.n, fresh.at);
  assert.deepEqual(seenInChat('lead2'), { n: 2, at: 2000 });
  assert.deepEqual(callState({ reply: fresh, unseen: true, seen: seenInChat('lead2') }), QUIET);
  // A mark saved before S29 (a bare number) still goes by entry number.
  localStorage.setItem('observatory.leadChat.seen', JSON.stringify({ old: 7 }));
  assert.deepEqual(seenInChat('old'), { n: 7 });
  assert.deepEqual(callState({ reply: { n: 7, text: 'x', at: 9 }, unseen: true, seen: seenInChat('old') }), QUIET);
});

// ---- which leads ----

const agents = { top: { archived: false }, la: { archived: false }, lb: { archived: false }, gone: { archived: true } };
const projects = { pa: { name: 'storefront' }, pb: { name: 'billing-api' }, pc: { name: 'old' } };
const cards = {
  pa: { lead: { agentId: 'la', model: 'haiku' } },
  pb: { lead: { agentId: 'lb', model: 'haiku', pet: { kind: 'turtle', coat: 'sea' } } },
  pc: { lead: { agentId: 'gone', model: 'haiku' } },
};
const topLead = { agentId: 'top', model: 'sonnet' };

test('the running leads, the top lead first, with their pets', () => {
  const got = leadsOf(cards, topLead, agents, projects);
  assert.deepEqual(got.map((l) => [l.agentId, l.title, l.model]), [
    ['top', 'Top lead', 'sonnet'],
    ['lb', 'billing-api lead', 'haiku'],
    ['la', 'storefront lead', 'haiku'],
  ]);
  assert.deepEqual(got[0].pet, TOP_PET);
  assert.deepEqual(got[1].pet, { kind: 'turtle', coat: 'sea' });
  assert.deepEqual(got[2].pet, defaultPet('storefront'));
  // What each one's chat is called (S29).
  assert.deepEqual(got.map((l) => l.name), [ALL_PROJECTS, 'billing-api', 'storefront']);
});

// A project cloned on this Mac (mac-obs) and on pc (pc-obs, its twin, listed
// as this Mac's), with a lead on each; billing-api only on pc.
const machineOf = { 'pc-obs': 'pc', 'pc-bill': 'pc', lpc: 'pc', lbill: 'pc', found: 'pc', task: 'pc' };
const twinOf = { 'pc-obs': 'mac-obs' };
const places = { machineOf, listed: (id) => twinOf[id] ?? id };
const mProjects = { 'mac-obs': { name: 'observatory' }, 'pc-obs': { name: 'obs-clone' }, 'pc-bill': { name: 'billing-api' } };
const mAgents = { lmac: { archived: false }, lpc: { archived: false }, lbill: { archived: false }, found: { archived: false } };
const mCards = {
  'mac-obs': { lead: { agentId: 'lmac', model: 'sonnet', level: 3 } },
  'pc-obs': { lead: { agentId: 'lpc', model: 'haiku', level: 1 } },
  'pc-bill': { lead: { agentId: 'lbill', model: 'haiku' } },
};

test("Given a project with a lead on this Mac and one on pc, then both are listed under it, each saying where it runs", () => {
  const got = leadsOf(mCards, null, mAgents, mProjects, places);
  assert.deepEqual(got.map((l) => [l.agentId, l.title, l.listedAs, l.machine, l.where]), [
    ['lbill', 'billing-api lead on pc', 'pc-bill', 'pc', 'pc'],
    ['lmac', 'observatory lead on This Mac', 'mac-obs', null, 'This Mac'],
    ['lpc', 'observatory lead on pc', 'mac-obs', 'pc', 'pc'],
  ]);
  // The twin is named as the project the list shows, and keeps its own card.
  const pcLead = got.find((l) => l.agentId === 'lpc');
  assert.equal(pcLead.name, 'observatory');
  assert.equal(pcLead.projectId, 'pc-obs');
  assert.equal(pcLead.level, 1);
  assert.equal(pcLead.acts, false);
  assert.deepEqual(leadsUnder(got, 'mac-obs').map((l) => l.agentId), ['lmac', 'lpc']);
});

test("Given only this Mac's lead, then it says nothing about where it runs", () => {
  const got = leadsOf({ 'mac-obs': mCards['mac-obs'] }, null, mAgents, mProjects, places);
  assert.deepEqual(got.map((l) => [l.title, l.where]), [['observatory lead', null]]);
});

test("Given a lead another machine's app started, then it's listed too, without a level", () => {
  const got = leadsOf({ 'mac-obs': mCards['mac-obs'] }, null, mAgents, mProjects, { ...places, found: [{ agentId: 'found', projectId: 'pc-obs' }] });
  assert.deepEqual(got.map((l) => [l.agentId, l.title, l.found ?? false, l.level]), [
    ['lmac', 'observatory lead on This Mac', false, 3],
    ['found', 'observatory lead on pc', true, null],
  ]);
  // One a card here names already isn't listed twice.
  const twice = leadsOf(mCards, null, mAgents, mProjects, { ...places, found: [{ agentId: 'lpc', projectId: 'pc-obs' }] });
  assert.equal(twice.filter((l) => l.agentId === 'lpc').length, 1);
});

test("Another machine's leads are found by their name in the main checkout or a lead's prompts, never a task or this Mac's", () => {
  const s = {
    agents: {
      found: { id: 'found', name: 'Lead obs-clone', archived: false, worktree_id: 'w-main', recent_prompts: [] },
      prompted: { id: 'prompted', name: 'Something', archived: false, worktree_id: 'w-main', recent_prompts: [{ text: '[observatory] finished: x' }] },
      task: { id: 'task', name: 'Lead obs-clone', archived: false, worktree_id: 'w-branch', recent_prompts: [] },
      top: { id: 'top', name: 'Lead', archived: false, worktree_id: 'w-main', recent_prompts: [] },
      old: { id: 'old', name: 'Lead obs-clone', archived: true, worktree_id: 'w-main', recent_prompts: [] },
      mine: { id: 'mine', name: 'Lead observatory', archived: false, worktree_id: 'w-mac', recent_prompts: [] },
    },
    worktrees: { 'w-main': { is_main: true, project_id: 'pc-obs' }, 'w-branch': { is_main: false, project_id: 'pc-obs' }, 'w-mac': { is_main: true, project_id: 'mac-obs' } },
    projects: mProjects,
    machineOf: { found: 'pc', prompted: 'pc', task: 'pc', top: 'pc', old: 'pc' },
  };
  assert.deepEqual(foundLeads(s, new Set()).map((f) => f.agentId), ['found', 'prompted']);
  assert.deepEqual(foundLeads(s, new Set(['found'])).map((f) => f.agentId), ['prompted']);
});

// ---- the avatar ----

test("every pet's avatar keeps its eyes inside the circle, centred", async () => {
  const { FACE, LEAD_KINDS, faceRows } = await import('../src/nebula/leadChat.ts');
  for (const kind of LEAD_KINDS) {
    const box = FACE[kind];
    const r = box.size / 2;
    const cx = box.x + r;
    const cy = box.y + r;
    const rows = faceRows(kind);
    const eyes = [];
    rows.forEach((row, y) => [...row].forEach((c, x) => c === 'K' && eyes.push([x, y])));
    assert.ok(eyes.length > 0, `${kind} has eyes`);
    // Each eye pixel's far corner sits within the circle.
    for (const [x, y] of eyes) {
      const dx = Math.max(Math.abs(x - cx), Math.abs(x + 1 - cx));
      const dy = Math.max(Math.abs(y - cy), Math.abs(y + 1 - cy));
      assert.ok(Math.hypot(dx, dy) <= r, `${kind}'s eye at ${x},${y} is inside its avatar`);
    }
    // The face's middle is the circle's middle, give or take a pixel and a half.
    const ex = eyes.reduce((a, [x]) => a + x + 0.5, 0) / eyes.length;
    assert.ok(Math.abs(ex - cx) <= 1.5, `${kind}'s eyes are centred (${ex} vs ${cx})`);
  }
});

test('an avatar blinks with the same box: its face stays where sit has it', async () => {
  const { LEAD_KINDS, faceRows } = await import('../src/nebula/leadChat.ts');
  for (const kind of LEAD_KINDS) assert.equal(faceRows(kind, 'blink').length, faceRows(kind, 'sit').length);
});
