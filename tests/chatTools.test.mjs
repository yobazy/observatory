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
    <ChatTools text={text} type={type} box={box} />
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

test('memory copies persist and quoting them only amends the current draft', async t => {
  const {page,ready}=await openPage(t,preview);
  const chat=page.getByLabel('Chat',{exact:true});
  await ready(chat);
  await chat.fill('Find checkout yesterday');
  await page.getByText('Find in memory',{exact:true}).click();
  await page.getByText('Collection · 0').click();
  await page.getByLabel('Add a note').fill('Check slow connections');
  await page.getByText('Save note').click();
  await page.getByText('Add collection to draft').click();
  assert.match(await chat.inputValue(),/^Find checkout yesterday\n\n> Note.*\n> Check slow connections$/);
  await chat.fill('Who is waiting?');
  await page.getByText('See questions').click();
  await ready(page.getByText(/Routine waits/));
  await page.getByRole('button',{name:'Close tools'}).click();
  assert.equal(await chat.inputValue(),'Who is waiting?');
  assert.equal(await page.evaluate(()=>window.sent),undefined);
  await page.reload();
  await ready(chat);
  await chat.fill('find slow connections');
  await page.locator('.ct-button').click();
  await ready(page.getByText('Check slow connections',{exact:true}));
  await page.getByText('Remove copy').click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('observatory.memory.collection')),null);
});

test('spoken timing has to be reviewed and confirmed, then can be adjusted while waiting', async t => {
  const {page,ready}=await openPage(t,preview);
  const chat=page.getByLabel('Chat',{exact:true});
  await ready(chat);
  const value='- Fix checkout\n- Test cart\nRun in order, tomorrow at 9';
  await chat.fill(value);
  await page.getByText('Plan 2 tasks').click();
  await page.locator('.ct-panel .btn-primary').click();
  const rows=page.locator('.route-tasks .route-text');
  await ready(rows.first());
  assert.equal(await rows.count(),2);
  assert.equal(await rows.nth(1).inputValue(),'Test cart');
  for(const target of await page.getByRole('radio',{name:'Home',exact:true}).all()) await target.click();
  const dispatch=page.locator('.route-review').getByRole('button',{name:'Dispatch',exact:true});
  assert.ok(await dispatch.isDisabled());
  const input=page.getByLabel('Adjust schedule');
  await input.fill('task 2 after 4');
  assert.ok(await page.locator('.plan-edit .btn').isDisabled());
  await input.fill('Run in order, tomorrow at 9');
  await page.locator('.plan-edit .btn').click();
  await dispatch.click();
  await ready(page.locator('.ct-status'));
  function read() { return page.evaluate(()=>JSON.parse(localStorage.getItem('observatory.dispatch.batches')).batches[0].tasks); }
  const tasks=await read();
  assert.equal(tasks[1].policy.after,tasks[0].id);
  assert.ok(tasks[1].policy.startAt>Date.now());
  assert.equal(await chat.inputValue(),value);
  await page.locator('.ct-button').click();
  await page.locator('.ct-queue summary').click();
  await page.getByLabel('Queued work',{exact:true}).selectOption(tasks[1].id);
  await page.getByLabel('Change queued task').fill('in 2 hours');
  await page.locator('.ct-queue .btn').click();
  const next=await read();
  assert.ok(Math.abs(next[1].policy.startAt-Date.now()-7200000)<10000);
  assert.equal(next[1].policy.after,tasks[0].id);
  assert.equal(await page.evaluate(()=>window.sent),undefined);
});

test('pointing at Send quotes its label without pressing it or changing the draft until confirmed', async t => {
  const {page,ready}=await openPage(t,preview);
  const chat=page.getByLabel('Chat',{exact:true});
  await ready(chat);
  await chat.fill('Explain this');
  await page.locator('.ct-button').click();
  await page.getByText('Point at something in Observatory').click();
  await ready(page.locator('.ct-point'));
  const rect=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();
  await page.mouse.click(rect.x+3,rect.y+3);
  assert.equal(await chat.inputValue(),'Explain this');
  await page.getByText('Quote in draft',{exact:true}).click();
  assert.equal((await chat.inputValue()).trim(),'Explain this\n\n> Send');
  assert.equal(await page.evaluate(()=>window.sent),undefined);
});
