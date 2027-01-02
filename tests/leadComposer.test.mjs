// A project lead with a conversation already under way. Keep nebula offline
// so we can read exactly what would go to the lead, in order.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openPage, src, until } from './support/page.mjs';

const PAGE = `
import { createRoot } from "react-dom/client";
import { LeadDesk } from "${src}components/LeadDesk.tsx";
import { standIn } from "${src}nebula/pane.ts";
import { getState, setState } from "${src}nebula/store.ts";
import { dropFiles } from "${src}nebula/dropfiles.ts";
const agent = { id: "lead", worktree_id: "w", name: "Lead demo", kind: "claude", status: "running", alive: true, unseen: false, session_id: "s", status_changed_at: Date.now(), model: "opus", effort: "low", recent_prompts: [] };
const lead = { agentId: "lead", projectId: "p", machine: null, pet: { kind: "dog", coat: "golden" }, name: "demo", title: "Demo lead", model: "opus", acts: false, level: 1, listedAs: "p", where: null };
setState({ agents: { lead: agent }, link: { state: "connecting" } });
window.queue = () => (getState().queue.lead ?? []).map(q => q.text);
window.drop = (paths = ["/tmp/home screen.png", "/tmp/demo.mov", "/tmp/notes.txt"]) => {
  const r = document.querySelector(".chat-compose").getBoundingClientRect();
  dropFiles(r.left + 20, r.top + 10, paths);
};
document.getElementById("root").style.cssText = "display:grid;grid-template:680px / 1060px";
const root = createRoot(document.getElementById("root"));
window.show = (status, text, suggestNext = true) => {
  setState({ prefs: { ...getState().prefs, suggestNext } });
  const entries = ["Lead instructions", "What changed?", text].map((text, n) => ({ n, kind: n === 2 ? "claude" : "you", text, at: 1000 + n, steps: [] }));
  standIn("lead", { entries, dropped: 0, turnEndedAt: null });
  root.render(<LeadDesk agent={{ ...agent, status }} lead={lead} />);
};
window.show("running", "The dashboard is ready.");
`;

const open = async (t, mode = 'preview') => {
  const options = mode === 'web' ? {
    swap: { '/web/platform.ts': (s) => s.replace('import.meta.env?.MODE === "web"', 'true') },
    before: [() => {
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => cmd === 'dictation' };
    }],
  } : mode === 'desktop' ? {
    swap: { '/nebula/attach.ts': (s) => s.replaceAll('isPreview()', 'false') },
  } : {};
  // openPage caches each bundle by its source, including the platform.
  const { page, ready } = await openPage(t, PAGE + '\n// ' + mode, options);
  const box = page.getByRole('textbox', { name: 'Message Demo lead' });
  await ready(box);
  await page.evaluate((css) => document.head.prepend(Object.assign(document.createElement('style'), { textContent: css })), readFileSync(`${src}styles.css`, 'utf8'));
  page.setDefaultTimeout(12_000);
  return { page, box, queued: () => page.evaluate(() => window.queue()) };
};

test('a suggested question stays editable with the dropped files and only Enter queues it', async (t) => {
  const { page, box, queued } = await open(t);
  await page.evaluate(() => window.drop());
  await page.getByRole('button', { name: 'Take demo.mov out of the reply' }).click();
  await page.getByRole('button', { name: "What's waiting on me?" }).click();
  assert.equal(await box.inputValue(), "What's waiting on me?");
  assert.deepEqual(await queued(), []);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Check this.');
  await page.keyboard.press('Enter');
  await until(queued, ["What's waiting on me?\nCheck this. '/tmp/home screen.png' /tmp/notes.txt"]);
  assert.equal(await box.inputValue(), '');
  assert.equal(await page.locator('.rd-attached').count(), 0);
});

test('the plus adds a file and a model switch goes ahead of the attachment-only message', async (t) => {
  const { page, box, queued } = await open(t);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  await page.getByText('Add files or photos…').click();
  await page.getByRole('button', { name: 'Take brief.pdf out of the reply' }).waitFor();
  assert.equal(await box.inputValue(), '');
  await page.locator('.rd-strip-model').click();
  assert.equal(await page.getByText('Continue in another agent').count(), 0);
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).first().click();
  await until(queued, ['/model sonnet']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await until(queued, ['/model sonnet', '/Users/dev/Documents/brief.pdf']);
});

test('a new reply offers follow-ups and turning suggestions off removes them', async (t) => {
  const { page, box } = await open(t);
  await page.evaluate(() => window.show('finished', 'The dashboard is ready.'));
  await page.getByRole('button', { name: "What's left to do?" }).click();
  assert.equal(await box.inputValue(), "What's left to do?");
  await box.fill('');
  await page.evaluate(() => window.show('finished', 'The dashboard is ready.', false));
  await until(() => page.getByRole('group', { name: 'Suggested next prompts' }).count(), 0);
});

test('a letter answers the open question only when the draft carries nothing else', async (t) => {
  const { page, box, queued } = await open(t);
  await page.evaluate(() => window.show('running', 'QUESTION Release: Ship today? | A Yes | B Wait'));
  await box.fill('A');
  await page.getByText('Answers Release').waitFor();
  assert.equal(await page.locator('.rd-next').count(), 0);
  await page.evaluate(() => window.drop());
  await page.locator('.rd-attached').waitFor();
  assert.equal(await page.locator('.desk-spoken').count(), 0);
  await box.press('Enter');
  await until(queued, ["A '/tmp/home screen.png' /tmp/demo.mov /tmp/notes.txt"]);
});

for (const web of [false, true]) {
  test(`a pending ${web ? 'web upload' : 'pasted file'} keeps a letter from answering the lead`, async (t) => {
    const { page, box, queued } = await open(t, web ? 'web' : 'desktop');
    await page.evaluate(() => window.show('running', 'QUESTION Release: Ship today? | A Yes | B Wait'));
    await box.fill('A');
    await page.getByText('Answers Release').waitFor();
    await page.evaluate(() => {
      window.heldFile = new Promise((resolve) => { window.finish = () => resolve('/tmp/brief.pdf'); });
      window.fetch = async () => Response.json({ path: await window.heldFile });
    });
    if (web) {
      await page.locator('.chat-compose input[type=file]').setInputFiles({ name: 'brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('demo') });
    } else {
      await box.evaluate((el) => {
        window.__TAURI_INTERNALS__ = { invoke: async (cmd) => cmd === 'attach_save' ? window.heldFile : [] };
        const clip = new DataTransfer();
        const file = new File(['demo'], 'brief.pdf', { type: 'application/pdf' });
        clip.items.add(file);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
      });
    }
    await box.press('Enter');
    assert.deepEqual(await queued(), []);
    assert.equal(await page.locator('.chat-send').isDisabled(), true);
    await page.evaluate(() => window.finish());
    await page.getByRole('button', { name: 'Take brief.pdf out of the reply' }).waitFor();
    await box.press('Enter');
    await until(queued, ['A /tmp/brief.pdf']);
  });
}

test('dictating on the web fills the lead draft for editing', async (t) => {
  const { page, box, queued } = await open(t, 'web');
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      start() { this.state = 'recording'; }
      stop() { this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
    };
    window.fetch = async () => Response.json({ text: 'Take a look' });
  });
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.getByRole('button', { name: 'Stop and put the words in the reply' }).click();
  await page.getByRole('button', { name: 'Dictate' }).waitFor();
  assert.equal(await box.inputValue(), 'Take a look');
  assert.deepEqual(await queued(), []);
});

test('sending immediately after a switch waits for its transcript lookup', async (t) => {
  const { page, box, queued } = await open(t, 'web');
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__.invoke = async (cmd) => {
      if (cmd === 'thread_transcript' && !window.release) return new Promise((resolve) => { window.release = () => resolve(null); });
    };
    window.drop(["/tmp/notes.txt"]);
  });
  await box.fill('Review this');
  await page.locator('.rd-strip-model').click();
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).first().click();
  await page.waitForFunction(() => !!window.release);
  await page.keyboard.press('Escape');
  await box.press('Enter');
  await until(() => box.inputValue(), '');
  await page.evaluate(() => window.release());
  await until(() => queued().then((q) => q.length), 2);
  assert.deepEqual(await queued(), ['/model sonnet', 'Review this /tmp/notes.txt']);
});

test('a later model selection keeps an earlier queued message on the model it was sent to', async (t) => {
  const { page, box, queued } = await open(t);
  const choose = async (name) => {
    await page.locator('.rd-strip-model').click();
    await page.getByRole('menuitemradio', { name }).first().click();
    await page.keyboard.press('Escape');
  };
  await choose(/Sonnet/);
  await box.fill('Review this');
  await box.press('Enter');
  await until(queued, ['/model sonnet', 'Review this']);
  await choose(/Opus/);
  await box.fill('Now write it');
  await box.press('Enter');
  await until(() => queued().then((q) => q.at(-1)), 'Now write it');
  assert.deepEqual(await queued(), ['/model sonnet', 'Review this', '/model opus', 'Now write it']);
});

test('a choice leaves the desk as soon as you answer, even while switching models', async (t) => {
  const { page, box, queued } = await open(t, 'web');
  await page.evaluate(() => {
    window.show('running', 'QUESTION Release: Ship today? | A Yes | B Wait');
    window.__TAURI_INTERNALS__.invoke = async (cmd) => {
      if (cmd === 'thread_transcript' && !window.release) return new Promise((resolve) => { window.release = () => resolve(null); });
    };
  });
  await page.locator('.rd-strip-model').click();
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).first().click();
  await page.waitForFunction(() => !!window.release);
  await page.keyboard.press('Escape');
  await box.fill('A');
  await page.getByText('Answers Release').waitFor();
  await box.press('Enter');
  await box.fill('B');
  assert.equal(await page.locator('.desk-spoken').count(), 0);
  await box.press('Enter');
  await page.evaluate(() => window.release());
  await until(() => queued().then((q) => q.length), 3);
  const [change, answer, text] = await queued();
  assert.equal(change, '/model sonnet');
  assert.match(answer, /answered "Release": A/);
  assert.equal(text, 'B');
});

test('a switch cannot get ahead of a message while the project lead checks its paste', async (t) => {
  const { page, box, queued } = await open(t, 'web');
  await box.evaluate((el) => {
    window.__TAURI_INTERNALS__.invoke = async (cmd) => {
      if (cmd === 'paste_save') return '/tmp/paste.txt';
      if (cmd === 'paste_read') return new Promise((resolve) => { window.release = () => resolve(''); });
    };
    const clip = new DataTransfer();
    clip.setData('text/plain', 'x'.repeat(2100));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
  });
  await page.getByText('Pasted text · 1 line').waitFor();
  await box.press('Enter');
  await page.waitForFunction(() => !!window.release);
  assert.equal(await page.locator('.rd-strip-model').getAttribute('aria-haspopup'), null);
  await page.evaluate(() => window.release());
  await until(queued, ['@/tmp/paste.txt']);
  assert.equal(await page.locator('.rd-strip-model').getAttribute('aria-haspopup'), 'menu');
});
