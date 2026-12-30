// Bigger tasks a lead suggests (S207): reading its line, what it's refused,
// adding the draft once, and what it hears of where they stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addPlan, isAdded, placedAsk, planAnswer, planRefusal, tasksLine } from '../src/nebula/leadPlans.ts';
import { actionName, askKey, decide, parseActions, withoutActions } from '../src/nebula/leadActions.ts';
import { levelRules } from '../src/nebula/lead.ts';
import { PLAN_NEWS, PLAN_RULES } from '../src/nebula/leadPlanRules.ts';
import { noteRoster, newRecord } from '../src/nebula/leadRecord.ts';
import { workspacesIn } from '../src/nebula/workspaces.ts';

const TASK = 'ASK task Checkout reliability: nobody loses their cart | agent: Find why carts lose items | you decide: The retry limit | agent checks: Run the checkout tests | you: Try it';
const STEP = 'ASK step checkout reliability: agent: Say in the cart when a sync gave up | before: run the checkout tests | why: The limit drops updates silently.';
const place = { machine: null, repo: '/r/shop' };
const [task] = parseActions(TASK);
const [step] = parseActions(STEP);
const added = () => addPlan([], task, 'k1', place, 5);

test('a bigger task and a step are read from their lines, with whose each step is', () => {
  assert.deepEqual(task, {
    kind: 'plan', plan: 'task', name: 'Checkout reliability', goal: 'nobody loses their cart',
    steps: [{ owner: 'work', text: 'Find why carts lose items' }, { owner: 'decide', text: 'The retry limit' }, { owner: 'check', text: 'Run the checkout tests' }, { owner: 'do', text: 'Try it' }],
  });
  assert.deepEqual(step, { kind: 'plan', plan: 'step', task: 'checkout reliability', step: { owner: 'work', text: 'Say in the cart when a sync gave up' }, before: 'run the checkout tests', why: 'The limit drops updates silently.' });
  assert.equal(withoutActions(`Here's a plan.\n${TASK}\n${STEP}`), "Here's a plan.");
  assert.deepEqual(parseActions(`\`\`\`\n${TASK}\n\`\`\``), []);
});

test("one that can't be read goes back with how to write it, and a sentence about one is left alone", () => {
  for (const [line, form] of [['ASK task Checkout: a goal', 'ASK task <name>'], ['ASK task Checkout: goal | robot: do it', 'ASK task <name>'], ['ASK task A long name of words: agent: x | you: y', 'ASK task <name>'], ['ASK step Checkout: do it', 'ASK step <its name>'], ['ASK step Checkout: agent: x | after: y', 'ASK step <its name>']]) {
    const [a, ...more] = parseActions(line);
    assert.equal(a.kind, 'unread', line);
    assert.ok(a.why.includes(form), a.why);
    assert.equal(more.length, 0);
  }
  assert.deepEqual(parseActions('ASK task lines are how I suggest one.'), []);
});

test('it is refused below Suggest, for a name taken, and a step for a task that is not there or has it', () => {
  const c = (level, workspaces) => ({ level, top: false, leadId: 'L', projectId: 'p', running: 0, maxTasks: 2, hold: null, branches: new Set(), threads: {}, nudges: () => 0, asked: () => false, worktrees: {}, workspaces });
  assert.match(decide(task, c(1, [])).reason, /needs Suggest/);
  assert.deepEqual(decide(task, c(2, [])), { ok: true });
  assert.match(decide(task, c(2, added())).reason, /already a "Checkout reliability"/);
  assert.match(planRefusal(step, []), /no bigger task called "checkout reliability"/);
  assert.equal(planRefusal(step, added()), null);
  assert.match(planRefusal({ ...step, step: { owner: 'do', text: 'try it' } }, added()), /in its plan already/);
  // A serve no app has told of the workspaces leaves it to you.
  assert.deepEqual(decide(step, c(2, null)), { ok: true });
});

test('added, a task is under its project with its plan and going; twice is once', () => {
  const list = added();
  const [w] = list;
  assert.deepEqual([w.name, w.goal, w.machine, w.repo, w.threads, w.active], ['Checkout reliability', 'nobody loses their cart', null, '/r/shop', [], 5]);
  assert.deepEqual(w.plan.map((s) => [s.owner ?? 'do', s.text]), task.steps.map((s) => [s.owner, s.text]));
  assert.equal(addPlan(list, task, 'k1', place, 9), list);
  assert.deepEqual(workspacesIn({ workspaces: list }), list);
  assert.ok(isAdded('k1', list) && !isAdded('k2', list));
});

test('a step goes before the one it names, found again after a rename, and never among those a thread is on', () => {
  const list = added();
  const put = placedAsk(step, list);
  const renamed = list.map((w) => ({ ...w, name: 'Carts' }));
  const next = addPlan(renamed, put, 'k2', place, 9);
  assert.deepEqual(next[0].plan.map((s) => s.text), ['Find why carts lose items', 'The retry limit', 'Say in the cart when a sync gave up', 'Run the checkout tests', 'Try it']);
  assert.equal(addPlan(next, put, 'k2', place, 10), next);
  const [w] = list;
  const busy = [{ ...w, run: { thread: 't', token: 'x', from: 0, ids: [w.plan[0].id], at: 1 } }];
  assert.equal(addPlan(busy, { ...put, before: 'Find why carts lose items' }, 'k3', place, 9)[0].plan[1].text, 'Say in the cart when a sync gave up');
  assert.deepEqual(addPlan([], put, 'k4', place, 9), []);
});

test('the lead hears what you did with it, and an ask is known by its words', () => {
  assert.equal(planAnswer(task, true, false), '[observatory] the user added your bigger task "Checkout reliability" (your ASK)');
  assert.equal(planAnswer(step, true, true), '[observatory] the user added your step for "checkout reliability": Say in the cart when a sync gave up (your ASK), with changes');
  assert.match(planAnswer(task, false, false), /said no to your bigger task/);
  assert.equal(askKey('L', 3, task, 7), 'L|3@7|ASK task Checkout reliability');
  assert.notEqual(actionName(step), actionName({ ...step, step: { owner: 'do', text: 'Other' } }));
});

test('the line of where they stand says what is left and whose, and is told once and again when it changes', () => {
  const list = added();
  const line = tasksLine(list);
  assert.equal(line, '[observatory] bigger tasks: "Checkout reliability" (goal: nobody loses their cart): 0 of 4 done; left: Find why carts lose items [agent, now, not sent yet]; The retry limit [the user]; Run the checkout tests [agent]; Try it [the user]');
  const r = noteRoster(newRecord(1, true), 'me', 1, line, true);
  assert.deepEqual(r.held, [line]);
  assert.equal(noteRoster(r, 'me', 2, line, true), null);
  // The newer line takes the older one's place.
  assert.deepEqual(noteRoster(r, 'me', 3, 'later', true).held, ['later']);
  // The top lead's first list is still only noted.
  assert.deepEqual(noteRoster(newRecord(1, true), 'me', 1, line).held, []);
});

test('a lead that may suggest is told how, in words its own lines are read by', () => {
  assert.ok(levelRules(2, 2).includes(PLAN_RULES) && levelRules(4, 2).includes(PLAN_RULES));
  assert.ok(!levelRules(1, 2).includes('ASK task'));
  assert.equal(PLAN_NEWS.split('\n').length, 1);
  assert.equal(parseActions(PLAN_NEWS).length, 0);
});
