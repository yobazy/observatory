import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './support/page.mjs';
import { listSuggestion, makeItems, parseList, dispatchItems, pasteList, appendItems } from '../src/nebula/dispatch.ts';

test('offer planning only for clear lists, with the same count the planner will get', () => {
  for (const list of ['1. Check the report\n2) Call Pat', '- [ ] Fix login\n- [ ] Add tests', '• One\n\n• Two', 'Fix the cart\nUpdate the tests']) {
    assert.equal(listSuggestion(list), 2);
  }
  for (const ordinary of ['Hello\nthere', 'One task', '- One\n  a detail', '1. [x] Finished\n2. Another', 'diff\n- old\n+ new', 'A\n- B', '/help']) {
    assert.equal(listSuggestion(ordinary), 0);
  }
});

test('planning is separate from the existing to-do list up to confirmation', () => {
  pasteList('An unrelated job');
  const items = makeItems(parseList('- Draft\n  Notes\n- Review'));
  assert.deepEqual(dispatchItems().map(i => i.text), ['An unrelated job']);
  appendItems(items);
  assert.deepEqual(dispatchItems().slice(1), items);
  assert.deepEqual(items[0].context, ['Notes']);
});

const preview = `
import React, { useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatTools } from './components/ChatTools';
import './styles.css';
function Preview() {
  const [text, type] = useState('');
  const box = useRef(null);
  return <form onSubmit={e => {e.preventDefault(); window.sent = text}}>
    <ChatTools text={text} box={box} />
    <textarea ref={box} aria-label="Chat" value={text} onChange={e => type(e.target.value)} />
    <button type="submit">Send</button>
  </form>;
}
createRoot(document.getElementById('root')).render(<Preview />);
`;

test('Tools keeps edits separate, allows backing out and never hijacks Send', async t => {
  const { page, ready } = await openPage(t, preview);
  const tools = page.locator('.ct-button');
  await ready(tools);
  const chat = page.getByLabel('Chat', {exact:true});
  const plan = page.getByLabel('Tasks to plan');
  await tools.click();
  await page.getByText('Try an example').click();
  assert.equal((await plan.inputValue()).split('\n').length, 3);
  await page.keyboard.press('Escape');
  assert.equal(await chat.inputValue(), '');
  assert.ok(await chat.evaluate(el => el === document.activeElement));
  const list = '- Update the site\n- Run tests';
  await chat.fill(list);
  assert.equal((await tools.innerText()).trim(), 'Plan 2 tasks');
  await tools.click();
  assert.equal(await plan.inputValue(), list);
  await plan.fill('Check the results');
  await chat.click();
  await tools.click();
  assert.equal(await plan.inputValue(), 'Check the results');
  await page.getByText('Reset to draft').click();
  await page.getByText('Review 2 tasks', {exact:false}).click();
  await ready(page.locator('.route-tasks'));
  await page.getByRole('button',{name:'Back',exact:true}).click();
  assert.equal(await plan.inputValue(), list);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => localStorage.getItem('observatory.dispatch')), null);
  assert.equal(await page.evaluate(() => window.sent), undefined);
  await page.getByText('Send', {exact:true}).click();
  assert.equal(await page.evaluate(() => window.sent), list);
});

test('confirming in chat adds only this list and leaves the chat in place with a dismissible status', async t => {
  const { page, ready } = await openPage(t, preview, { before: [() => {
    localStorage.setItem('observatory.dispatch', JSON.stringify({items:[{id:'previous',text:'Earlier',context:[],checked:false,at:1}]}));
  }] });
  const chat = page.getByLabel('Chat', {exact:true});
  await ready(chat);
  await chat.fill('Check the totals');
  await page.locator('.ct-button').click();
  await page.locator('.ct-panel .btn-primary').click();
  await ready(page.locator('.route-tasks'));
  await page.locator('.route-review').getByRole('button', {name:'Dispatch',exact:true}).click();
  await ready(page.locator('.ct-status'));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('observatory.dispatch')).items);
  assert.deepEqual(saved.map(i => i.text), ['Earlier','Check the totals']);
  assert.ok(saved[1].batchId);
  assert.equal(saved[0].batchId, undefined);
  assert.equal(await page.evaluate(() => window.sent), undefined);
  assert.equal(await chat.inputValue(), 'Check the totals');
  await page.getByRole('button', {name:'Hide plan status'}).click();
  assert.equal(await page.locator('.ct-status').count(), 0);
});
