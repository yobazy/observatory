import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './support/page.mjs';

const preview = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { useKept, KeptPassages, useTarget } from './components/reader/KeptPassages';
const root = createRoot(document.querySelector('#root'));
function Thread({id, text}) {
  const shelf = useKept(id, [{ n: 4, at: 123, kind: 'claude', text }]);
  const [target, set] = useTarget(id);
  return <>
    <button onClick={() => shelf.keep(4, 'First')}>One</button>
    <button onClick={() => shelf.keep(4, 'Second')}>Two</button>
    <output>{target?.quote}</output>
    <KeptPassages shelf={shelf} show={n => window.jump = n} latest={() => window.jump = -1}
      quote={(entry, quote) => set({entry, quote, shot: null, passage: true})} />
  </>;
}
window.visit = (id, text = 'First and Second') => root.render(<Thread key={id} id={id} text={text} />);
window.visit('one');
`;

test('saved passages and reply targets stay in their thread, stale excerpts survive without linking to a replacement', async t => {
  const { page, ready } = await openPage(t, preview, { swap: {
    '/reader/Md.tsx': () => 'export const copy = text => window.copied = text;',
    '/nebula/store.ts': () => 'export const flash = () => {};',
  } });
  const click = name => page.getByRole('button', { name }).click();
  await ready(page.locator('output').locator('..'));
  await click('One');
  await page.getByLabel('Reminder').fill('Verify');
  await click('One');
  await click('Copy handoff');
  assert.equal(await page.evaluate(() => window.copied), '> First\n\nVerify');
  await click('Two');
  await page.getByRole('searchbox').fill('verify');
  await click('Reply about this');
  await page.evaluate(() => window.visit('two'));
  await page.waitForFunction(() => !document.querySelector('section'));
  assert.equal(await page.locator('output').textContent(), '');
  await page.evaluate(() => window.visit('one'));
  await click(/Kept · 2/);
  assert.equal(await page.locator('output').textContent(), 'First');
  await page.getByRole('searchbox').fill('Second');
  await click('Go to reply');
  assert.equal(await page.evaluate(() => window.jump), 4);
  await click(/Latest/);
  assert.equal(await page.evaluate(() => window.jump), -1);
  await page.evaluate(() => window.visit('one', 'Different message'));
  await click(/Kept · 2/);
  await ready(page.getByText('Source changed or unavailable', { exact: false }));
  assert.equal(await page.getByText('Go to reply').count(), 0);
  await click('Remove');
  await click('Remove');
  assert.equal(await page.evaluate(() => localStorage.getItem('observatory.kept')), null);
  // Another window keeps one: it shows here, and keeping one here leaves it.
  await page.evaluate(() => {
    localStorage.setItem('observatory.kept', JSON.stringify({ one: [{ entry: 4, sourceAt: 123, fingerprint: 1, text: 'Elsewhere', saved: 1, note: '' }] }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'observatory.kept' }));
  });
  await ready(page.getByRole('button', { name: /Kept · 1/ }));
  await click('One');
  await ready(page.getByRole('button', { name: /Kept · 2/ }));
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('observatory.kept')).one.map(c => c.text)), ['First', 'Elsewhere']);
});
