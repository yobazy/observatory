// What Decisions says didn't arrive (notArrived.ts), and words that turn a
// prompt down, kept until their thread has them (answerSend.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notArrived } from '../src/nebula/notArrived.ts';
import { openPage, src } from './support/page.mjs';

const agents = { a: {}, b: {}, old: { archived: true } };
const out = (agent, phase, at = 1) => ({ [agent]: { id: `${agent}-1`, agent, key: `${agent}:5`, text: '1 A', phase, at } });
const list = (over) => notArrived({ words: {}, going: new Set(), outs: {}, agents, focus: null, ...over });

test('an answer that failed or never showed up is said, and one on its way is not', () => {
  for (const phase of ['failed', 'unknown']) assert.deepEqual(list({ outs: out('a', phase) }).map((m) => m.id), ['a-1'], phase);
  for (const phase of ['sending', 'confirming', 'queued']) assert.deepEqual(list({ outs: out('a', phase) }), [], phase);
});

test('the card on screen says its own', () => {
  assert.deepEqual(list({ outs: out('a', 'failed'), focus: 'a:5' }), []);
});

test('an archived thread, or one not listed, is not pointed to', () => {
  const words = { w1: { agent: 'old', text: 'x', at: 1 }, w2: { agent: 'gone', text: 'y', at: 2 } };
  assert.deepEqual(list({ words, outs: out('old', 'failed') }), []);
});

test('two for one thread are two, the newest first', () => {
  const words = { w1: { agent: 'a', text: 'x', at: 3 }, w2: { agent: 'a', text: 'y', at: 5 } };
  assert.deepEqual(list({ words, outs: out('a', 'unknown', 4) }).map((m) => m.id), ['w2', 'a-1', 'w1']);
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { denyInWords, useNotArrived, takeBack, letGo } from "${src}nebula/answerSend.ts";
import { draftFor } from "${src}nebula/drafts.ts";
import { setState } from "${src}nebula/store.ts";
setState({ agents: { a: { id: "a", name: "agent-1", kind: "shell", status: "finished", alive: false, worktree_id: "w" } } });
function Page() {
  window.missing = useNotArrived(null);
  return createElement("p", null, "missing " + window.missing.length);
}
Object.assign(window, { denyInWords, takeBack, letGo, draftFor });
createRoot(document.getElementById("root")).render(createElement(Page));
`;
const open = async (t, before) => {
  const { page, ready } = await openPage(t, PAGE, { before });
  await ready(page.getByText(/^missing/));
  return page;
};
const T = { timeout: 90_000 };

test('closing the app while they are being sent loses nothing: they are said, and go back in the reply box', T, async (t) => {
  const page = await open(t);
  await page.evaluate(() => void window.denyInWords('a', 'keep dist', async () => {}, async () => {}, () => new Promise(() => {})));
  assert.equal(await page.evaluate(() => window.missing.length), 0);
  await page.reload();
  await page.getByText('missing 1').waitFor();
  assert.equal(await page.evaluate(() => (window.takeBack(window.missing[0]), window.draftFor('a'))), 'keep dist');
  await page.getByText('missing 0').waitFor();
});

test('ones that fail are said till you dismiss them, and ones that went are not', T, async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.denyInWords('a', 'fine', async () => {}, async () => {}, async () => {}));
  await page.getByText('missing 0').waitFor();
  await page.evaluate(() => window.denyInWords('a', 'lost', async () => {}, async () => {}, async () => Promise.reject(new Error('no'))).catch(() => {}));
  await page.getByText('missing 1').waitFor();
  await page.evaluate(() => window.letGo(window.missing[0]));
  await page.getByText('missing 0').waitFor();
});

test('a No that could not be pressed keeps nothing: its box still has the words', T, async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.denyInWords('a', 'x', async () => Promise.reject(new Error('no terminal')), async () => {}, async () => {}).catch(() => {}));
  await page.reload();
  await page.getByText('missing 0').waitFor();
});

test('a prompt still closing when it is given up on keeps the words, and trying them again is one notice', T, async (t) => {
  const page = await open(t);
  const slow = () => page.evaluate(() => window.denyInWords('a', 'keep dist', async () => {}, async () => Promise.reject(new Error('still up')), async () => {}).catch(() => {}));
  await slow();
  await page.getByText('missing 1').waitFor();
  await slow();
  assert.equal(await page.evaluate(() => window.missing.length), 1);
  // Not even one that couldn't be pressed takes them.
  await page.evaluate(() => window.denyInWords('a', 'keep dist', async () => Promise.reject(new Error('gone')), async () => {}, async () => {}).catch(() => {}));
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.missing.length), 1);
});

test('two for one thread go back together, in the order written', T, async (t) => {
  const words = { w1: { agent: 'a', text: 'first', at: 1 }, w2: { agent: 'a', text: 'second', at: 2 } };
  const page = await open(t, [(w) => localStorage.getItem('observatory.decisions.lost') ?? localStorage.setItem('observatory.decisions.lost', w), JSON.stringify(words)]);
  await page.getByText('missing 2').waitFor();
  assert.equal(await page.evaluate(() => (window.takeBack(window.missing[0]), window.draftFor('a'))), 'first\nsecond');
  await page.getByText('missing 0').waitFor();
});

test('an answer that did not arrive can be dismissed, and stays so', T, async (t) => {
  const out = { a: { id: 'a-1', agent: 'a', key: 'a:5', name: 'agent-1', text: '1 A', phase: 'failed', at: 1, answer: {}, as: {} } };
  const page = await open(t, [(o) => sessionStorage.seeded || (localStorage.setItem('observatory.decisions.out', o), (sessionStorage.seeded = '1')), JSON.stringify(out)]);
  await page.getByText('missing 1').waitFor();
  await page.evaluate(() => window.letGo(window.missing[0]));
  await page.getByText('missing 0').waitFor();
  await page.reload();
  await page.getByText('missing 0').waitFor();
});
