import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, errorPrompt, isLocalUrl, linkPlace, overlaps, pageKey, problems, rateGate, tabFor } from '../src/nebula/browserText.ts';
import { commentPrompt } from '../src/nebula/commentText.ts';

test('the address bar fills in what a dev server address leaves out', () => {
  assert.equal(addressOf('5173'), 'http://localhost:5173');
  assert.equal(addressOf(':3000/cart'), 'http://localhost:3000/cart');
  assert.equal(addressOf('localhost:8080/a'), 'http://localhost:8080/a');
  assert.equal(addressOf('app.localhost:1420'), 'http://app.localhost:1420');
  assert.equal(addressOf('example.com'), 'https://example.com');
  assert.equal(addressOf('http://127.0.0.1:9000'), 'http://127.0.0.1:9000');
  assert.equal(addressOf('   '), null);
});

test('only this machine counts as a dev server', () => {
  assert.ok(isLocalUrl('http://localhost:5173/'));
  assert.ok(isLocalUrl('http://127.0.0.1:8000'));
  assert.ok(isLocalUrl('http://shop.localhost:3000'));
  assert.ok(!isLocalUrl('https://github.com/x'));
  assert.ok(!isLocalUrl('http://localhost.example.com'));
  assert.ok(!isLocalUrl('nonsense'));
});

test('a menu over the page counts only where the boxes meet', () => {
  const page = { x: 100, y: 100, w: 400, h: 300 };
  assert.ok(overlaps(page, { x: 450, y: 80, w: 100, h: 40 }));
  assert.ok(!overlaps(page, { x: 0, y: 0, w: 100, h: 100 }), 'touching at a corner');
  assert.ok(!overlaps(page, { x: 600, y: 120, w: 50, h: 50 }));
});

test('comments on a live page survive a reload with a new query', () => {
  assert.equal(pageKey('http://localhost:5173/cart?step=2#pay'), 'http://localhost:5173/cart');
});

const e = (level, text, extra = {}) => ({ at: 0, kind: 'console', level, text, ...extra });

test('errors go to the agent once each, with where they were thrown', () => {
  const logs = [
    e('log', 'cart loaded'),
    e('warn', 'Each child should have a key'),
    e('error', 'GET /api/shipping → 500 Internal Server Error', { kind: 'network' }),
    e('error', "TypeError: Cannot read properties of undefined (reading 'total')\n    at tick (index.html:30:5)", {
      kind: 'exception',
      source: 'http://localhost:5199/:30:5',
    }),
    e('error', 'GET /api/shipping → 500 Internal Server Error', { kind: 'network' }),
  ];
  assert.equal(problems(logs).length, 3);
  assert.equal(problems(logs, true).length, 4);
  assert.equal(
    errorPrompt('http://localhost:5199/', problems(logs)),
    'The page at http://localhost:5199/ reported these problems in the browser. Please find the cause and fix it:\n\n' +
      '1. [network error] (2 times) GET /api/shipping → 500 Internal Server Error\n' +
      "2. [uncaught error] (at http://localhost:5199/:30:5) TypeError: Cannot read properties of undefined (reading 'total')\n" +
      '       at tick (index.html:30:5)',
  );
});

test('a flood of errors keeps the newest and says how many were left out', () => {
  const logs = Array.from({ length: 40 }, (_, i) => e('error', `boom ${i}`));
  const prompt = errorPrompt('http://localhost:3000/', logs);
  assert.ok(prompt.includes('boom 39'));
  assert.ok(!prompt.includes('boom 9\n'));
  assert.ok(prompt.endsWith('(10 older messages left out.)'));
});

test('comments on a running page ask for the code to change, not a file', () => {
  const prompt = commentPrompt('http://localhost:5173/cart', 'live', [
    { id: '1', target: { selector: 'button#checkout', tag: 'button', text: 'Check out' }, note: 'Make it green', sent: false },
  ]);
  assert.equal(
    prompt,
    'Feedback on the running page at http://localhost:5173/cart. Please change the code that renders it:\n\n' +
      '1. The <button> "Check out" (button#checkout): Make it green',
  );
});

test('web links open outside and dev servers here, until Settings says otherwise', () => {
  assert.equal(linkPlace('https://github.com/a/b', {}), 'outside');
  assert.equal(linkPlace('https://github.com/a/b', { web: true }), 'here');
  assert.equal(linkPlace('http://localhost:5173/', {}), 'here');
  assert.equal(linkPlace('http://localhost:5173/', { dev: false, web: true }), 'outside');
  // pc's localhost, opened at pc's address, is still a dev server.
  assert.equal(linkPlace('http://pc.example.ts.net:5173/', { local: 'http://localhost:5173/' }), 'here');
});

test('⌥ sends a link to the other place, and mail never comes here', () => {
  assert.equal(linkPlace('https://github.com/a/b', {}, true), 'here');
  assert.equal(linkPlace('https://github.com/a/b', { web: true }, true), 'outside');
  assert.equal(linkPlace('http://localhost:5173/', {}, true), 'outside');
  assert.equal(linkPlace('mailto:a@b.test', { web: true }, true), 'outside');
  assert.equal(linkPlace('javascript:alert(1)', { web: true }), 'outside');
});

test('a page already in a tab is shown there; a dev server goes to its own tab', () => {
  const open = ['https://github.com/a', 'http://localhost:5173/cart', ''];
  assert.deepEqual(tabFor(open, 'https://github.com/a'), { tab: 0, go: false });
  assert.equal(tabFor(open, 'https://github.com/b'), null);
  assert.deepEqual(tabFor(open, 'http://localhost:5173'), { tab: 1, go: false });
  assert.deepEqual(tabFor(open, 'http://localhost:5173/about'), { tab: 1, go: true });
  assert.equal(tabFor(open, 'http://localhost:3000'), null);
});

test('a page can ask for only so many tabs in a row', () => {
  const allow = rateGate(2, 1000);
  assert.deepEqual([allow(0), allow(10), allow(20), allow(1005), allow(1006)], [true, true, false, true, false]);
});

test('a dev server picked in an empty tab opens in that tab, unless a tab is already on it', async () => {
  const { tabTo } = await import('../src/nebula/browserText.ts');
  assert.deepEqual(tabTo(['https://github.com/a', ''], 'http://localhost:5173/', 1), { tab: 1, go: true });
  assert.deepEqual(tabTo(['http://localhost:5173/cart', ''], 'http://localhost:5173/', 1), { tab: 0, go: false });
  // Not from an empty tab, or that tab has a page by now: a new one.
  assert.equal(tabTo(['https://github.com/a', ''], 'http://localhost:5173/'), null);
  assert.equal(tabTo(['https://github.com/a'], 'http://localhost:5173/', 0), null);
  assert.equal(tabTo([''], 'http://localhost:5173/', 4), null);
});

test('a tab comes back after a relaunch on its page, at the size its new webview starts at', async () => {
  const { restoredPage } = await import('../src/nebula/browserText.ts');
  const page = { target: 'http://localhost:5173/', nav: 7, url: 'http://localhost:5173/cart', title: 'Cart', loading: false, errors: 2, warnings: 0, zoom: 1.5 };
  assert.deepEqual(restoredPage(page), { ...page, target: 'http://localhost:5173/cart', zoom: 1, loading: true });
  assert.deepEqual(restoredPage({ ...page, url: '', target: '' }), { ...page, url: '', target: '', zoom: 1, loading: false });
});
