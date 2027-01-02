// The top lead's page in a real browser: what holds it, and that nothing you
// are reading jumps as a reply lands. The page is the app's own
// (LeadTalk.tsx), bundled with its one thread stood in.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openPage, pause, src, still } from './support/page.mjs';

const ASK = '**Two things**\n\n**Needs you**\n\n1. Send the invoices?  A Tonight · B Wait\n2. Merge the fix?  A Yes · B No\n3. Tell the team?  A Yes · B No';

const PAGE = `
import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { LeadTalk } from "${src}components/LeadTalk.tsx";
import { standIn } from "${src}nebula/pane.ts";
import { dropFiles } from "${src}nebula/dropfiles.ts";
window.dropNext = () => {
  const r = document.querySelector(".chat-compose").getBoundingClientRect();
  dropFiles(r.left + 10, r.top + 10, ["/tmp/next.txt"]);
};
import { setState } from "${src}nebula/store.ts";
window.queueSwitch = () => setState({ queue: { lead: [{ id: "switch", text: "/model sonnet" }, { id: "level", text: "/effort low" }] } });
const agent = { id: "lead", worktree_id: "w", name: "Lead", kind: "claude", status: "finished", archived: false, archived_at: 0, alive: true, unseen: false, session_id: "s", claude_session_id: "s", status_changed_at: 1000, model: null, effort: null, recent_prompts: [] };
setState({ agents: { lead: agent }, link: { state: "connected" } });
const lines = [];
const say = (kind, text) => { lines.push({ n: lines.length, kind, text, at: Math.floor(Date.now() / 1000) - 60 + lines.length, steps: [] }); };
window.say = (...all) => { for (const [kind, text] of all) say(kind, text); standIn("lead", { entries: [...lines], dropped: 0, turnEndedAt: 1000000 }); };
window.say(["you", "How is it going?"], ["claude", "All well."]);
document.getElementById("root").style.cssText = "display:grid;grid-template:700px / 1100px";
createRoot(document.getElementById("root")).render(createElement(LeadTalk, { agent, lead: { agentId: "lead", projectId: null, machine: null, pet: { kind: "jaguar", coat: "jaguar" }, name: "All projects", title: "Top lead", model: null, acts: false, level: null, listedAs: null, where: null } }));
`;

/** Waits for the hello to be all there, or gone, however slow the machine is. */
const hello = (page, there) =>
  page
    .waitForFunction((there) => {
      const el = document.querySelector('.talk-hello');
      const { visibility, opacity } = getComputedStyle(el);
      return there ? visibility === 'visible' && opacity === '1' : visibility === 'hidden';
    }, there, { timeout: 15_000 })
    .catch(() => assert.fail(there ? 'the hello never showed with nothing open' : 'the hello is still over the question'));

const open = async (t, reduced = false, more = {}) => {
  const { page, ready } = await openPage(t, more.swap ? `${PAGE}\n// ${Object.keys(more.swap).join(',')}` : PAGE, more);
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page.getByText('All well.'));
  // The app's own styles, under the parts' as the app has them.
  await page.evaluate((css) => document.head.prepend(Object.assign(document.createElement('style'), { textContent: css })), readFileSync(`${src}styles.css`, 'utf8'));
  // They come late here, so the hello fades in: its place isn't settled till it has.
  await hello(page, true);
  return page;
};

test('an open question holds the page: the hello goes, and only the first is large', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.evaluate((ask) => window.say(['you', 'What now?'], ['claude', ask]), ASK);
  await page.locator('.rd-q').nth(2).waitFor();
  await hello(page, false);
  const sizes = await page.locator('.rd-q-text').evaluateAll((all) => all.map((el) => parseFloat(getComputedStyle(el).fontSize)));
  assert.equal(sizes.length, 3);
  assert.ok(sizes[0] > sizes[1] * 1.4 && sizes[1] === sizes[2], `sizes: ${sizes}`);
  assert.match(await page.locator('.talk-state').innerText(), /Needs your answer/);
});

// Where the first reply is just after two more lines land, and once it's all still.
const landing = (page) =>
  page.evaluate(async () => {
    const row = document.querySelector('[data-n="1"]');
    const top = () => row.getBoundingClientRect().top;
    const frame = () => new Promise(requestAnimationFrame);
    const before = top();
    window.say(['you', 'And the rest?'], ['claude', 'Nothing else is open.']);
    while (!document.querySelector('[data-n="3"]')) await frame();
    const first = top();
    const glides = row.getAnimations().map((a) => Number(a.effect.getTiming().duration));
    await new Promise((r) => setTimeout(r, 1200));
    return { before, first, glides, after: top() };
  });

test('what you read glides as a reply lands, with no jump', { timeout: 90_000 }, async (t) => {
  const { before, first, glides, after } = await landing(await open(t));
  assert.ok(before - after > 40, `it should have moved up: ${before} to ${after}`);
  assert.ok(Math.abs(first - before) < (before - after) / 2, `it jumped: ${before}, then ${first}, on its way to ${after}`);
  // The first frame alone can't tell a glide from a cut.
  assert.ok(glides.some((ms) => ms > 300), `it moves for ${glides} ms`);
});

test('under Reduce motion it is in its place at once', { timeout: 90_000 }, async (t) => {
  const { first, glides, after } = await landing(await open(t, true));
  assert.deepEqual(glides, []);
  assert.ok(Math.abs(first - after) < 1, `${first} is not ${after}`);
});

test('older lines are not drawn again as you type', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  // A line drawn again runs its date through this.
  await page.evaluate(() => {
    window.drawn = 0;
    const create = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format').get;
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', { configurable: true, get() { window.drawn++; return create.call(this); } });
    window.say(...Array.from({ length: 60 }, (_, i) => (i % 2 ? ['claude', `Answer ${i}`] : ['you', `Question ${i}`])));
  });
  await page.getByText('Answer 59').waitFor();
  // Whatever they draw late isn't the typing's.
  await pause(page, 400);
  assert.ok(await page.evaluate(() => window.drawn) > 30, 'the lines were drawn');
  await page.evaluate(() => (window.drawn = 0));
  await page.locator('textarea').last().focus();
  await page.keyboard.type('hello there', { delay: 20 });
  const drawn = await page.evaluate(() => window.drawn);
  // The newest reply can still be answered in words, so it may be.
  assert.ok(drawn <= 11 * 2, `${drawn} lines were drawn again for 11 letters`);
});

test('an answer of your own is written on the question, and Enter goes on to the box', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.evaluate((ask) => window.say(['you', 'What now?'], ['claude', ask]), ASK);
  const more = page.getByRole('button', { name: 'Something else…' });
  await more.nth(2).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Decline' }).count(), 0);
  await more.first().click();
  await page.keyboard.type('Apart from the big one');
  assert.match(await page.locator('.rd-picked').innerText(), /1: None of these: Apart from the big one/);
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('.chat-compose textarea').evaluate((el) => el === document.activeElement), 'Enter should go to the box, where it sends');
  await page.getByRole('button', { name: 'Decision 1: back to the options' }).click();
  await page.locator('.rd-picked').waitFor({ state: 'detached' });
});

test('an answer of your own can be typed in the strip over the box, and its card says the same', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  await page.evaluate((ask) => window.say(['you', 'What now?'], ['claude', ask], ['you', 'And the rest?'], ['claude', Array.from({ length: 40 }, (_, i) => `Line ${i}`).join('\n\n')]), ASK);
  const strip = page.locator('.rd-open');
  // The strip is for questions scrolled out of sight.
  await page.locator('.chat-log').getByText('Line 39').waitFor();
  await still(page);
  await page.locator('.chat-log').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await strip.waitFor();
  if (!(await strip.evaluate((el) => el.open))) await strip.locator('summary').click();
  await strip.getByRole('button', { name: 'Something else…' }).first().click();
  await page.keyboard.type('Only the old ones');
  assert.equal(await strip.locator('textarea').inputValue(), 'Only the old ones');
  assert.equal(await page.locator('.chat-compose textarea').inputValue(), '');
  assert.equal(await page.locator('.chat-log .rd-change-words').inputValue(), 'Only the old ones');
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('.chat-compose textarea').evaluate((el) => el === document.activeElement));
  // Cancelled in the strip, the words are gone from the card too.
  await strip.getByRole('button', { name: 'Decision 1: back to the options' }).click();
  await page.locator('.chat-log').getByRole('button', { name: 'Something else…' }).first().evaluate((el) => el.click());
  assert.equal(await page.locator('.chat-log .rd-change-words').inputValue(), '');
});

test('a reply that only asks you to do something, with nothing to pick, is on the page and can be answered', { timeout: 90_000 }, async (t) => {
  const page = await open(t);
  const wrong = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.evaluate(() => window.say(['you', 'Is it ready?'], ['claude', '**Ready to try.**\n\n**Needs you**\n\nRun it on the Mac and tell me what you see.'], ['you', 'And the other?'], ['claude', '**That too.**\n\n**Needs you**\n\n1. Open the app once.']));
  await page.getByText('Run it on the Mac').waitFor();
  await page.getByText('Open the app once').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Something else…' }).count(), 0);
  const box = page.locator('.chat-compose textarea');
  await box.fill('It works');
  assert.ok(await page.locator('.chat-send').isEnabled());
  assert.deepEqual(wrong, []);
});

test('More context asks about one question only, and leaves what you picked and wrote alone', { timeout: 90_000 }, async (t) => {
  const page = await open(t, false, { swap: { 'nebula/leadDeskActions.ts': (code) => code.replace(/export async function sayToLead\([^{]*\{/, (m) => `${m}\n  (window.told ??= []).push(words); if (Date.now()) return "sent";`) } });
  await page.evaluate((ask) => window.say(['you', 'What now?'], ['claude', ask]), ASK);
  const more = page.getByRole('button', { name: 'More context', exact: true });
  await more.nth(2).waitFor();
  await page.getByRole('radio').nth(2).click();
  await page.locator('.chat-compose textarea').fill('and one more thing');
  await more.first().click();
  await page.getByRole('button', { name: 'Getting more context…' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Getting more context…' }).count(), 1);
  assert.equal(await more.count(), 2);
  assert.equal(await page.getByRole('radio', { checked: true }).count(), 1);
  assert.equal(await page.locator('.chat-compose textarea').inputValue(), 'and one more thing');
  const told = await page.evaluate(() => window.told);
  assert.equal(told.length, 1);
  assert.match(told[0], /^More context, please, before I answer "Send the invoices\?"/);
  await page.evaluate((line) => window.say(['you', line], ['claude', '**Here it is**\n\n**Needs you**\n\n1. Send the invoices? They stopped halfway last night.  A Tonight · B Wait']), told[0]);
  await page.getByText('They stopped halfway').waitFor();
  assert.equal(await more.count(), 3, 'the new one, and the two that were left alone');
  assert.equal(await page.getByRole('radio', { checked: true }).count(), 1);
});

test('a model and effort waiting in the queue leave the top lead’s question open', async (t) => {
  const page = await open(t, true);
  await page.evaluate(() => window.say(['claude', 'ASK_USER: Ship today?']));
  await page.getByText('Asks you', { exact: true }).waitFor();
  await page.evaluate(() => window.queueSwitch());
  await page.locator('.rd-strip-model').click();
  await page.getByRole('menuitemradio', { name: /Sonnet/, checked: true }).first().waitFor({ timeout: 4500 });
  assert.equal(await page.getByText('Asks you', { exact: true }).count(), 1);
  assert.equal(await page.locator('.rd-next').count(), 0);
});

test('a drop while the top lead checks a paste keeps the whole draft for the next send', async (t) => {
  const page = await open(t, true, { swap: { 'reader/Pastes.tsx': (s) => s.replaceAll('isPreview()', 'false') } });
  const box = page.getByRole('textbox', { name: 'Message the top lead' });
  await box.fill('Please review');
  await box.evaluate((el) => {
    window.__TAURI_INTERNALS__ = { invoke: async (cmd) => {
      if (cmd === 'paste_save') return '/tmp/paste.txt';
      if (cmd === 'paste_read') return new Promise((resolve) => { window.release = () => resolve(''); });
    } };
    const clip = new DataTransfer();
    clip.setData('text/plain', 'x'.repeat(2100));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
  });
  await page.getByText('Pasted text · 1 line').waitFor({ timeout: 5000 });
  await box.press('Enter');
  await page.waitForFunction(() => !!window.release, undefined, { timeout: 5000 });
  assert.equal(await page.locator('.rd-strip-model').getAttribute('aria-haspopup'), null);
  await page.evaluate(() => window.dropNext());
  const file = page.getByRole('button', { name: 'Take next.txt out of the reply' });
  await file.waitFor({ timeout: 5000 });
  await page.evaluate(() => window.release());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await box.inputValue(), 'Please review');
  assert.equal(await file.count(), 1);
  assert.equal(await page.locator('.rd-paste').count(), 1);
});
