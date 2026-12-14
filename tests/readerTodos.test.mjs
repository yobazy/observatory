import test from 'node:test';
import assert from 'node:assert/strict';
import { currentTodo, latestTodos, openTodos, parseTodos, planStepSaid, replayPlans, runPlan, stepKey, todosDone } from '../src/nebula/readerTodos.ts';

const LIST = {
  todos: [
    { content: 'Find where slugs are made', status: 'completed', activeForm: 'Finding where slugs are made' },
    { content: 'Spell out letters', status: 'in_progress', activeForm: 'Spelling out letters' },
    { content: 'Run the tests', status: 'pending', activeForm: 'Running the tests' },
  ],
};

test('a TodoWrite reads as its list', () => {
  const list = parseTodos(LIST);
  assert.deepEqual(list.map((t) => [t.content, t.status]), [
    ['Find where slugs are made', 'completed'],
    ['Spell out letters', 'in_progress'],
    ['Run the tests', 'pending'],
  ]);
  assert.equal(todosDone(list), '1/3');
  assert.equal(currentTodo(list), 'Spelling out letters');
});

test('anything that is not a list reads as none', () => {
  assert.equal(parseTodos(undefined), null);
  assert.equal(parseTodos(null), null);
  assert.equal(parseTodos({ todos: 'x' }), null);
  assert.equal(parseTodos('todos'), null);
});

test('odd items are made sense of', () => {
  const list = parseTodos({ todos: [{ content: '  ' }, { content: 'A', status: 'blocked' }, { content: 'B', status: 'completed', activeForm: '' }, null, 7] });
  assert.deepEqual(list, [
    { content: 'A', status: 'pending' },
    { content: 'B', status: 'completed' },
  ]);
  assert.equal(currentTodo(list), null, 'nothing under way');
  assert.equal(currentTodo([{ content: 'C', status: 'in_progress' }]), 'C', 'its words when it has no active form');
});

test('the latest list docks while some of it is left', () => {
  const step = (input) => ({ tool: 'TodoWrite', target: '', ok: true, input });
  const e = (n, steps) => ({ n, kind: 'steps', text: '', at: 0, steps });
  const done = { todos: LIST.todos.map((t) => ({ ...t, status: 'completed' })) };
  assert.equal(openTodos([e(0, [step(LIST)]), e(1, [{ tool: 'Read', target: '', ok: true }])]).length, 3);
  assert.equal(openTodos([e(0, [step(LIST)]), e(1, [step(done)])]), null, 'all done since');
  assert.equal(todosDone(latestTodos([e(0, [step(LIST)]), e(1, [step(done)])])), '3/3', 'the Progress strip keeps it, done');
  assert.equal(openTodos([e(0, [step(done), step(LIST)])]).length, 3, 'the last call in a run counts');
  assert.equal(openTodos([]), null);
  const you = { n: 9, kind: 'you', text: 'next thing', at: 0, steps: [] };
  assert.equal(openTodos([e(0, [step(LIST)]), you]), null, 'a list from before your last message');
  assert.equal(latestTodos([e(0, [step(done)]), you]), null, 'done or not');
  assert.equal(openTodos([you, e(10, [step(LIST)])]).length, 3, 'one from this turn');
});

// The Task tools, as transcript.rs hands them over: what each call was given
// (`input`) and what its result gave back (`output`).
const create = (subject, id, extra = {}) => ({
  tool: 'TaskCreate',
  target: subject,
  ok: id === undefined ? null : true,
  input: { subject, ...extra },
  ...(id === undefined ? {} : { output: { id } }),
});
const update = (taskId, change, ok = true) => ({ tool: 'TaskUpdate', target: '', ok, input: { taskId, ...change } });
const steps = (n, list) => ({ n, kind: 'steps', text: '', at: 0, steps: list });
const said = (list) => list?.map((t) => `${t.status === 'completed' ? 'x' : t.status === 'in_progress' ? '>' : ' '} ${t.content}`);

test('the Task tools replay into the same list a TodoWrite gives', () => {
  const entries = [
    steps(0, [
      create('Find where slugs are made', '1', { activeForm: 'Finding where slugs are made' }),
      create('Spell out letters', '2', { activeForm: 'Spelling out letters' }),
      create('Run the tests', '3'),
      update('1', { status: 'in_progress' }),
    ]),
    { n: 1, kind: 'claude', text: 'Found it.', at: 0, steps: [] },
    steps(2, [update('1', { status: 'completed' }), update('2', { status: 'in_progress', subject: 'Spell out letters outside ASCII' })]),
  ];
  const plans = replayPlans(entries);
  assert.deepEqual(said(runPlan(entries[0], plans).list), ['> Find where slugs are made', '  Spell out letters', '  Run the tests']);
  assert.equal(runPlan(entries[0], plans).at, 3, "shown once, under the run's last plan step");
  const now = openTodos(entries);
  assert.deepEqual(said(now), ['x Find where slugs are made', '> Spell out letters outside ASCII', '  Run the tests']);
  assert.equal(currentTodo(now), 'Spelling out letters', 'its active form outlives a new subject');
  assert.equal(todosDone(now), '1/3');
  assert.equal(plans.named.get(stepKey(2, 1)), 'Spell out letters', 'a step names the task as it was');
  assert.equal(planStepSaid(entries[2].steps[0]), 'Finished a task');
  assert.equal(planStepSaid(entries[2].steps[1]), 'Started a task');
  assert.equal(planStepSaid(entries[0].steps[0]), 'Added a task');
});

test('a deleted task leaves the list, and an empty list docks nothing', () => {
  const entries = [steps(0, [create('A', '1'), create('B', '2'), update('2', { status: 'deleted' })])];
  assert.deepEqual(said(openTodos(entries)), ['  A']);
  assert.equal(planStepSaid(entries[0].steps[2]), 'Removed a task');
  entries.push(steps(1, [update('1', { status: 'deleted' })]));
  assert.equal(openTodos(entries), null);
  assert.deepEqual(runPlan(entries[1], replayPlans(entries)).list, []);
});

test('an update to a task the thread never made is passed over', () => {
  const entries = [steps(0, [create('A', '1'), update('9', { status: 'completed' }), update('', { status: 'completed' })])];
  const plans = replayPlans(entries);
  assert.deepEqual(said(openTodos(entries, plans)), ['  A']);
  assert.equal(plans.after.has(stepKey(0, 1)), false, 'it says nothing about the plan');
  assert.equal(plans.named.has(stepKey(0, 1)), false);
});

test('a failed call changes nothing', () => {
  const entries = [steps(0, [create('A', '1'), update('1', { status: 'completed' }, false), { ...create('B', '2'), ok: false }])];
  assert.deepEqual(said(openTodos(entries)), ['  A']);
});

test('creates that came back out of order still read in id order', () => {
  // Three creates in one message; the third came back first and got id 1.
  const entries = [steps(0, [create('First asked', '3'), create('Second asked', '2'), create('Third asked', '1'), create('Not back yet')])];
  assert.deepEqual(said(openTodos(entries)), ['  Third asked', '  Second asked', '  First asked', '  Not back yet']);
  const ten = [steps(0, [create('Ten', '10'), create('Nine', '9')])];
  assert.deepEqual(said(openTodos(ten)), ['  Nine', '  Ten'], 'counted, not spelled');
});

test('a TaskList puts the list right, and a TaskGet a task', () => {
  const entries = [
    steps(0, [
      create('A', '1', { activeForm: 'Doing A' }),
      create('B'),
      {
        tool: 'TaskList',
        target: '',
        ok: true,
        output: { tasks: [{ id: '1', subject: 'A', status: 'in_progress' }, { id: '2', subject: 'B', status: 'pending' }] },
      },
    ]),
  ];
  const now = openTodos(entries);
  assert.deepEqual(said(now), ['> A', '  B'], 'the create still out is now known by its id');
  assert.equal(currentTodo(now), 'Doing A', 'what the list never says is kept');
  entries[0].steps.push(update('2', { status: 'completed' }), { tool: 'TaskGet', target: '', ok: true, output: { task: { id: '1', subject: 'A', status: 'completed' } } });
  assert.equal(openTodos(entries), null, 'all done');
  assert.equal(planStepSaid(entries[0].steps[2]), 'Looked over the plan');
  // A list that comes back empty empties the plan; one not back yet says nothing.
  entries.push(steps(1, [{ tool: 'TaskList', target: '', ok: true, output: { tasks: [] } }]));
  assert.deepEqual(runPlan(entries[1], replayPlans(entries)).list, []);
  entries.push(steps(2, [{ tool: 'TaskList', target: '', ok: null }]));
  assert.equal(runPlan(entries[2], replayPlans(entries)), null);
});

test('whichever tool was used last says what the plan is', () => {
  const write = (todos) => ({ tool: 'TodoWrite', target: '', ok: true, input: { todos } });
  const entries = [
    steps(0, [write([{ content: 'Old way', status: 'in_progress' }])]),
    steps(1, [create('New way', '1')]),
  ];
  assert.deepEqual(said(openTodos(entries)), ['  New way'], 'TodoWrite then Task');
  entries.push(steps(2, [write([{ content: 'Back to TodoWrite', status: 'pending' }])]));
  assert.deepEqual(said(openTodos(entries)), ['  Back to TodoWrite']);
  entries.push(steps(3, [update('1', { status: 'in_progress' })]));
  assert.deepEqual(said(openTodos(entries)), ['> New way'], 'the tasks were kept all along');
  const plans = replayPlans(entries);
  assert.deepEqual(said(runPlan(entries[0], plans).list), ['> Old way'], 'each run shows its own');
});
