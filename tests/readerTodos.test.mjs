import test from 'node:test';
import assert from 'node:assert/strict';
import { currentTodo, openTodos, parseTodos, todosDone } from '../src/nebula/readerTodos.ts';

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
  assert.equal(openTodos([e(0, [step(done), step(LIST)])]).length, 3, 'the last call in a run counts');
  assert.equal(openTodos([]), null);
  const you = { n: 9, kind: 'you', text: 'next thing', at: 0, steps: [] };
  assert.equal(openTodos([e(0, [step(LIST)]), you]), null, 'a list from before your last message');
  assert.equal(openTodos([you, e(10, [step(LIST)])]).length, 3, 'one from this turn');
});
