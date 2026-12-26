import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './support/page.mjs';

const preview = `
import React, { useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { ReplyContext } from './components/reader/ReplyContext';

function Preview() {
  const box = useRef(null);
  const [show, setShow] = useState(true);
  const pointed = { entry: 1, passage: true, quote: 'Run the tests on the Linux desktop first. If the machine is busy, keep the task queued and tell me when it can start.' };
  return <div className="rd-compose" style={{width: '540px'}}>
    {show && <ReplyContext pointed={pointed} remove={() => setShow(false)} resume={() => box.current.focus()} />}
    <textarea ref={box} defaultValue="Yes, " />
  </div>;
}
createRoot(document.querySelector('#root')).render(<Preview />);
`;

test('reviewing and removing a quote returns to the draft without losing the caret', async t => {
  const { page, ready } = await openPage(t, preview);
  const toggle = page.locator('.rd-review');
  await ready(toggle);
  const draft = page.locator('textarea');
  await draft.focus();
  await page.keyboard.press('End');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await page.locator('.rd-quote').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.insertText('keep it queued.');
  assert.equal(await draft.inputValue(), 'Yes, keep it queued.');
  await page.keyboard.press('Home');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await page.getByRole('button', { name: 'Stop pointing at that reply' }).click();
  await page.keyboard.type('Agreed. ');
  assert.equal(await draft.inputValue(), 'Agreed. Yes, keep it queued.');
  assert.equal(await toggle.count(), 0);
});
