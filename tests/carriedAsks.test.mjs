// Decisions earlier replies left open, as the card's own questions when the
// latest reply asks nothing (src/nebula/carriedAsks.ts, InboxItem.tsx).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carriedAnswer, carriedAsks, carriedCard, carriedPicks, withCarried } from '../src/nebula/carriedAsks.ts';
import { NO_ANSWER, outgoing, unmarked } from '../src/nebula/inboxAnswers.ts';
import { answersGiven, openDecisions } from '../src/nebula/openDecisions.ts';
import { readCard } from '../src/nebula/replycard.ts';
import { suggested } from '../src/nebula/replyPicks.ts';
import { openPage, pause, src, until } from './support/page.mjs';

const LOG = [
  '**Two leads now.**\n\n**Needs you**\n3. Keep both?  A yes · B no',
  '**The report is late.**\n\n**Needs you**\n1. Send it?  A today (my pick) · B Monday\n2. Tell Sam?  A yes · B no',
  "Names are back to normal. I'd pick 1A.\n\n**🟠 Keep open: the questions above**",
];
const entries = LOG.flatMap((text, i) => [{ n: i * 2, kind: 'you', text: 'go on' }, { n: i * 2 + 1, kind: 'claude', text }]);
const latest = readCard(LOG[2]);
const earlier = openDecisions(entries, 5);
const all = carriedAsks(latest, earlier);

test('they are asked newest reply first, numbered from 1, each knowing where it is from', () => {
  assert.deepEqual(all.map((c) => [c.ask.n, c.entry, c.n, c.of]), [[1, 3, 1, 2], [2, 3, 2, 2], [3, 1, 3, 1]]);
});

test('a reply that asks something itself keeps its own questions', () => {
  assert.equal(carriedAsks(readCard(LOG[1]), earlier), null);
  assert.equal(carriedAsks(latest, []), null);
});

test('only what each question recommends counts, not what the latest reply says', () => {
  assert.deepEqual(suggested(carriedCard(latest, all)), { 1: 'A' });
});

test('"(my pick)" comes off an option without leaving a gap before its full stop', () => {
  const [label] = unmarked(readCard('**Needs you**\n1. Tonight?  A resend both (my pick). I check first. · B drop both')).asks[0].options.map((o) => o.label);
  assert.equal(label, 'resend both. I check first.');
});

test('a pick goes to the reply that asked, and comes back by its number here', () => {
  const back = withCarried({ 3: { 2: 'B' } }, all, { 3: 'A' });
  assert.deepEqual(back, { 3: { 2: 'B' }, 1: { 3: 'A' } });
  assert.deepEqual(carriedPicks(all, back), { 2: 'B', 3: 'A' });
});

test('"3 B" typed in the box answers the third one here, against its own reply', () => {
  const a = carriedAnswer(latest, 5, earlier, { ...NO_ANSWER, draft: '3 B' });
  assert.equal(outgoing(earlier, a), 'About your reply that starts "Two leads now.": 3 B');
  const words = { ...NO_ANSWER, draft: 'what is this about?' };
  assert.equal(carriedAnswer(latest, 5, earlier, words), words);
});

test('a letter and words of your own to one reply are both read back as answers', () => {
  const text = outgoing(earlier, { ...NO_ANSWER, back: { 3: { 1: 'B', 2: 'only by email' } } });
  assert.deepEqual(answersGiven([...entries, { n: 6, kind: 'you', text }])[3], { 1: 'B', 2: 'only by email' });
});

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement, useRef, useState } from "react";
import { InboxItem } from "${src}components/InboxItem.tsx";
import { readCard } from "${src}nebula/replycard.ts";
import { openDecisions } from "${src}nebula/openDecisions.ts";
const entries = ${JSON.stringify(entries)};
const card = readCard(entries[5].text);
const agent = { id: "a1", name: "agent-1", kind: "claude", status: "finished", alive: true, worktree_id: "w", status_changed_at: 1 };
window.sent = [];
function Page() {
  const [earlier, setEarlier] = useState(openDecisions(entries, 5));
  window.drop = (entry) => setEarlier((e) => e.filter((d) => d.entry !== entry));
  const [answer, set] = useState({ picks: {}, draft: "", back: {}, seen: {}, changed: [] });
  window.back = answer.back;
  const handler = useRef(null), laterButton = useRef(null), heard = useRef(null);
  if (!heard.current) {
    heard.current = true;
    window.addEventListener("keydown", (e) => {
      if (e.repeat || e.target.matches("textarea, input") || (e.key === "Enter" && e.target.matches("button"))) return;
      if (handler.current?.(e)) e.preventDefault();
    });
  }
  const no = () => {};
  return createElement(InboxItem, {
    keys: { focused: true, held: false, handler, later: null, back: false, onLater: no, laterButton }, onFocus: no, waiting: { agent, card, n: 5, asked: null, prompt: false, earlier }, project: "p", branch: "b", root: "", leaving: false,
    answer, onAnswer: set, checkFresh: async () => [], onHeldBack: no, onMovedOn: no, claim: () => true, release: no, onSendAll: no, out: undefined,
    onDeliver: (a, text) => window.sent.push(text), onSent: no, onGone: no,
  });
}
createRoot(document.getElementById("root")).render(createElement(Page));
`;
const T = { timeout: 90_000 };
const open = async (t) => {
  const { page, ready } = await openPage(t, PAGE);
  const at = page.locator('.stage-q');
  await ready(at);
  const on = () => at.textContent();
  const k = async (key, next) => {
    await page.keyboard.press(key);
    if (next) await until(on, next);
    // A question just up takes no key for a moment (AGAIN_MS, InboxItem.tsx).
    await pause(page, 500);
  };
  return { page, k, on, sent: () => page.evaluate(() => window.sent), back: () => page.evaluate(() => window.back) };
};

test('one is up at a time, by keys, and what goes names each reply', T, async (t) => {
  const { page, k, on, sent } = await open(t);
  assert.equal(await on(), 'Send it?');
  assert.equal(await page.locator('.inbox-earlier').count(), 0);
  await k('b', 'Tell Sam?');
  await k('ArrowRight', 'Keep both?');
  await k('a', 'Tell Sam?');
  await k('a', 'Ready to send');
  await k('Enter');
  await until(sent, ['About your reply that starts "Two leads now.": 3 A\nAbout your reply that starts "The report is late.": 1 B, 2 A']);
});

test('one answer can go without the rest', T, async (t) => {
  const { page, k, sent } = await open(t);
  await k('a', 'Tell Sam?');
  await page.getByRole('button', { name: 'Send 1 answer' }).click();
  await page.waitForFunction(() => window.sent.length);
  assert.deepEqual(await sent(), ['About your reply that starts "The report is late.": 1 A']);
});

test('the question up stays up when others go from under it', T, async (t) => {
  const { page, k, on, back } = await open(t);
  await k('3', 'Keep both?');
  await page.evaluate(() => window.drop(3));
  // It's the only one left, and no other comes up in its place.
  await page.locator('.stage-steps-row').waitFor({ state: 'detached' });
  await pause(page, 500);
  assert.equal(await on(), 'Keep both?');
  await k('b');
  await until(back, { 1: { 3: 'B' } });
});

test('putting a reply away goes on to the next one, with its picks dropped', T, async (t) => {
  const { page, k, on, back } = await open(t);
  await k('a', 'Tell Sam?');
  await page.getByRole('button', { name: 'Put both of its questions away' }).click();
  await until(on, 'Keep both?');
  await until(back, {});
});
