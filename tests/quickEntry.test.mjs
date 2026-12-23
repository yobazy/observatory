import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  QUICK_ENTRY_DEFAULT,
  hotkeyFromKeys,
  hotkeyLabel,
  hotkeyPlan,
  wantedHotkeys,
  takeAt,
  typed,
  atQuery,
  matchProjects,
  keyAction,
  routeOf,
  fallbackProject,
  liveTarget,
  readDraft,
  ASSISTANT,
  doLine,
  resolveDo,
  quickNote,
} from '../src/nebula/quickEntry.ts';
import { PAGES } from '../src/nebula/intent.ts';
import { SETTINGS_TABS } from '../src/nebula/settingsRows.ts';
import { settingDefaults, isChanged, resetFor } from '../src/nebula/settingsChanged.ts';
import { QUICK_CAPTURE_DEFAULT } from '../src/nebula/quickCapture.ts';

const press = (p) => ({ code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...p });
const key = (k, mods = {}) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

// ---- the hotkey: registered at start, re-registered when changed, off unregisters ----

test('at start, Quick entry registers ⌃⌥Space and quick capture its own hotkey', () => {
  const wanted = wantedHotkeys({ quickCapture: QUICK_CAPTURE_DEFAULT, quickEntry: QUICK_ENTRY_DEFAULT });
  assert.deepEqual(hotkeyPlan([], wanted), {
    unregister: [],
    register: [
      { key: 'Control+Alt+Space', action: 'entry' },
      { key: 'Control+Alt+N', action: 'capture' },
    ],
  });
});

test('changing the Quick entry hotkey in Settings drops the old one and registers the new, leaving quick capture alone', () => {
  const before = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Control+Alt+Space' });
  const after = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Shift+Command+K' });
  assert.deepEqual(hotkeyPlan(before, after), {
    unregister: ['Control+Alt+Space'],
    register: [{ key: 'Shift+Command+K', action: 'entry' }],
  });
});

test('turning Quick entry off unregisters it and registers nothing', () => {
  const before = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'Control+Alt+Space' });
  const after = wantedHotkeys({ quickCapture: 'Control+Alt+N', quickEntry: 'off' });
  assert.deepEqual(after, [{ key: 'Control+Alt+N', action: 'capture' }]);
  assert.deepEqual(hotkeyPlan(before, after), { unregister: ['Control+Alt+Space'], register: [] });
  // Both off: everything goes.
  assert.deepEqual(hotkeyPlan(after, wantedHotkeys({ quickCapture: 'off', quickEntry: 'off' })), { unregister: ['Control+Alt+N'], register: [] });
});

test('while Settings records a hotkey none is registered, and they come back after', () => {
  const p = { quickCapture: 'Control+Alt+N', quickEntry: 'Control+Alt+Space' };
  const before = wantedHotkeys(p);
  assert.deepEqual(hotkeyPlan(before, []), { unregister: ['Control+Alt+Space', 'Control+Alt+N'], register: [] });
  assert.deepEqual(hotkeyPlan([], wantedHotkeys(p)), { unregister: [], register: before });
});

test('when both hotkeys are the same keys Quick entry has them, and a move between them re-registers the key', () => {
  const clash = wantedHotkeys({ quickCapture: 'Control+Alt+Space', quickEntry: 'control+option+space' });
  assert.deepEqual(clash, [{ key: 'control+option+space', action: 'entry' }]);
  // The same key now doing the other thing is dropped and registered again.
  const was = [{ key: 'Control+Alt+Space', action: 'capture' }];
  const now = [{ key: 'Control+Alt+Space', action: 'entry' }];
  assert.deepEqual(hotkeyPlan(was, now), { unregister: ['Control+Alt+Space'], register: now });
});

test('the Quick entry row is unchanged at ⌃⌥Space and changed when off or set to another, and putting it back clears the pref', () => {
  const defaults = settingDefaults([]);
  const at = (prefs) => isChanged(defaults, 'quick-entry', { prefs, settings: {}, layout: 'river' });
  assert.equal(at({}), false);
  assert.equal(at({ quickEntry: 'Control+Alt+Space' }), false);
  // One set by hand, the old ⌥Space among them, stays and counts as changed.
  assert.equal(at({ quickEntry: 'Alt+Space' }), true);
  assert.equal(at({ quickEntry: 'off' }), true);
  assert.equal(at({ quickEntry: 'Shift+Command+K' }), true);
  assert.deepEqual(resetFor(defaults, 'quick-entry', { prefs: { quickEntry: 'off' }, settings: {}, layout: 'river' }), { kind: 'prefs', prefs: { quickEntry: undefined } });
});

// ---- recording a hotkey, and writing it as macOS does ----

const recorded = JSON.parse(readFileSync(new URL('./fixtures/hotkeys/recorded.json', import.meta.url), 'utf8'));

test('a key press with ⌃, ⌥ or ⌘ records the hotkey the plugin takes, written as macOS writes it', () => {
  for (const c of recorded.cases) {
    assert.deepEqual(hotkeyFromKeys(press(c.press)), { hotkey: c.hotkey }, c.hotkey);
    assert.equal(hotkeyLabel(c.hotkey), c.label, c.hotkey);
  }
});

test('recording waits through modifiers and refuses a bare key, ⇧ with a key, and keys the plugin lacks', () => {
  assert.deepEqual(hotkeyFromKeys(press({ code: 'AltLeft', altKey: true })), { waiting: true });
  assert.deepEqual(hotkeyFromKeys(press({ code: 'MetaRight', metaKey: true })), { waiting: true });
  assert.match(hotkeyFromKeys(press({ code: 'KeyK' })).error, /Hold ⌃, ⌥ or ⌘/);
  assert.match(hotkeyFromKeys(press({ code: 'KeyK', shiftKey: true })).error, /Hold ⌃, ⌥ or ⌘/);
  assert.match(hotkeyFromKeys(press({ code: 'IntlRo', altKey: true })).error, /can't be a hotkey/);
});

test('a hotkey written in Settings older ways reads the same: Option, Super and Off', () => {
  assert.equal(hotkeyLabel('Option+Super+N'), '⌥⌘N');
  assert.equal(hotkeyLabel('Command+Control+Space'), '⌃⌘Space');
  assert.equal(hotkeyLabel('off'), 'Off');
});

// ---- targets and @project ----

const targets = {
  projects: [
    { id: 'p-api', name: 'demo-api', key: 1 },
    { id: 'p-web', name: 'demo-web', key: 2 },
    { id: 'p-plant', name: 'plantwise', key: null },
  ],
  assistant: 'Lead',
  fallback: 'p-web',
};
const noLead = { ...targets, assistant: null };

test('a leading @project and a space picks the project and leaves the message', () => {
  assert.deepEqual(takeAt('@plantwise fix the cart total', targets.projects), {
    target: { kind: 'project', id: 'p-plant' },
    text: 'fix the cart total',
  });
  // A start only one project's name begins with is enough; case doesn't matter.
  assert.deepEqual(takeAt('@PLANT check prices', targets.projects), { target: { kind: 'project', id: 'p-plant' }, text: 'check prices' });
  assert.deepEqual(takeAt('@demo-web ', targets.projects), { target: { kind: 'project', id: 'p-web' }, text: '' });
  // Part of just one name, when none starts with it: what the box suggests first.
  assert.deepEqual(takeAt('@web add a route', targets.projects), { target: { kind: 'project', id: 'p-web' }, text: 'add a route' });
});

test('an @ that names no one project is left in the message', () => {
  assert.equal(takeAt('@demo refactor', targets.projects), null, 'two projects start with demo');
  assert.equal(takeAt('@nobody hi', targets.projects), null);
  assert.equal(takeAt('@o hi', targets.projects), null, 'part of two names');
  assert.equal(takeAt('mail me@demo-web later', targets.projects), null, 'only a leading @');
  assert.equal(takeAt('@demo-web', targets.projects), null, 'not until the space');
});

test('typing @project and a space in the box switches the chip and clears the token', () => {
  const d = { text: '', target: ASSISTANT };
  assert.deepEqual(typed('@demo-api add a health route', d, targets), { text: 'add a health route', target: { kind: 'project', id: 'p-api' } });
  assert.deepEqual(typed('hello', d, targets), { text: 'hello', target: ASSISTANT });
});

test('an @ being typed suggests the name first, then names starting with it, then ones holding it', () => {
  assert.equal(atQuery('@we'), 'we');
  assert.equal(atQuery('@'), '');
  assert.equal(atQuery('@we x'), null);
  assert.deepEqual(matchProjects('demo', targets.projects).map((p) => p.id), ['p-api', 'p-web']);
  assert.deepEqual(matchProjects('web', targets.projects).map((p) => p.id), ['p-web']);
  assert.deepEqual(matchProjects('demoapi', targets.projects).map((p) => p.id), ['p-api']);
});

// ---- Enter sends to the right place, Esc keeps the draft ----

test('Enter sends to the assistant when one runs, and ⌘Enter opens it too', () => {
  const d = { text: '  what is left on the release?  ', target: ASSISTANT };
  assert.deepEqual(keyAction(key('Enter'), d, targets), {
    do: 'send',
    text: 'what is left on the release?',
    route: { to: 'assistant', line: 'Sends to Lead.' },
    open: false,
  });
  assert.equal(keyAction(key('Enter', { metaKey: true }), d, targets).open, true);
});

test('Enter to the assistant with none running starts a task in the last project used, and says so first', () => {
  const d = { text: 'tidy the README', target: ASSISTANT };
  assert.deepEqual(keyAction(key('Enter'), d, noLead).route, {
    to: 'project',
    id: 'p-web',
    line: 'No assistant running: this starts a task in demo-web.',
    fellBack: true,
  });
  assert.deepEqual(routeOf(ASSISTANT, { ...noLead, projects: [], fallback: null }).to, 'nowhere');
});

test('Enter to a project starts a task in it', () => {
  const d = { text: 'add a health route', target: { kind: 'project', id: 'p-api' } };
  assert.deepEqual(keyAction(key('Enter'), d, targets).route, { to: 'project', id: 'p-api', line: 'Starts a task in demo-api.', fellBack: false });
});

test('Enter sends nothing from an empty box or a half-typed @, and ⇧Enter is a new line', () => {
  assert.equal(keyAction(key('Enter'), { text: '   ', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter'), { text: '@dem', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter', { shiftKey: true }), { text: 'two\nlines', target: ASSISTANT }, targets), null);
  assert.equal(keyAction(key('Enter', { isComposing: true }), { text: 'かな', target: ASSISTANT }, targets), null);
});

test('Esc closes the box and keeps the draft, target and all, for next time', () => {
  const d = { text: 'half a thought', target: { kind: 'project', id: 'p-plant' } };
  assert.deepEqual(keyAction(key('Escape'), d, targets), { do: 'close', keep: d });
  // Kept across a restart too: what's saved reads back the same.
  assert.deepEqual(readDraft(JSON.stringify(d)), d);
});

test('⌘0 picks the assistant and ⌘1–9 the sidebar\'s numbered projects; Tab finishes an @', () => {
  const d = { text: 'x', target: ASSISTANT };
  assert.deepEqual(keyAction(key('2', { metaKey: true }), d, targets), { do: 'draft', draft: { text: 'x', target: { kind: 'project', id: 'p-web' } } });
  assert.deepEqual(keyAction(key('0', { metaKey: true }), { ...d, target: { kind: 'project', id: 'p-web' } }, targets).draft.target, ASSISTANT);
  assert.equal(keyAction(key('3', { metaKey: true }), d, targets), null, 'no project has ⌘3');
  assert.deepEqual(keyAction(key('Tab'), { text: '@plan', target: ASSISTANT }, targets), { do: 'draft', draft: { text: '', target: { kind: 'project', id: 'p-plant' } } });
  assert.equal(keyAction(key('Tab'), { text: 'no at', target: ASSISTANT }, targets), null);
});

test('the last project used is the one open in the main window, else Quick entry\'s last, else the first', () => {
  const projects = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(fallbackProject({ selected: 'b', lastQuick: 'c', projects }), 'b');
  assert.equal(fallbackProject({ selected: null, lastQuick: 'c', projects }), 'c');
  assert.equal(fallbackProject({ selected: 'gone', lastQuick: 'gone-too', projects }), 'a');
  assert.equal(fallbackProject({ selected: null, lastQuick: null, projects: [] }), null);
});

test('a draft for a project removed since goes back to the assistant; a broken one reads as empty', () => {
  assert.deepEqual(liveTarget({ kind: 'project', id: 'gone' }, targets), ASSISTANT);
  assert.deepEqual(liveTarget({ kind: 'project', id: 'p-api' }, targets), { kind: 'project', id: 'p-api' });
  assert.deepEqual(readDraft('{not json'), { text: '', target: ASSISTANT });
  assert.deepEqual(readDraft(JSON.stringify({ text: 'hi', target: { kind: 'project' } })), { text: 'hi', target: ASSISTANT });
  assert.deepEqual(readDraft(null), { text: '', target: ASSISTANT });
});

// ---- S144: a command shows a Do line and runs in the main window ----

const thread = (id, name, project, projectName, o = {}) => ({ id, name, project, projectName, branch: 'main', machine: null, busy: false, needsYou: false, recentAt: 0, ...o });
/** Projects garden, plantwise and blog; Old docs (in garden) is open. */
const world = {
  projects: [
    { id: 'p-garden', name: 'garden', machine: null },
    { id: 'p-plantwise', name: 'plantwise', machine: null },
    { id: 'p-blog', name: 'blog', machine: null },
  ],
  threads: [
    thread('t-fix', 'Login fix', 'p-plantwise', 'plantwise', { recentAt: 4 }),
    thread('t-copy', 'Login copy', 'p-blog', 'blog', { recentAt: 3 }),
    thread('t-redesign', 'Blog redesign', 'p-blog', 'blog', { recentAt: 2 }),
    thread('t-docs', 'Old docs', 'p-garden', 'garden', { recentAt: 1 }),
  ],
  pages: PAGES,
  settingsTabs: SETTINGS_TABS,
  settings: [],
  openThread: 't-docs',
};
const said = {
  projects: [
    { id: 'p-garden', name: 'garden', key: 1 },
    { id: 'p-plantwise', name: 'plantwise', key: 2 },
    { id: 'p-blog', name: 'blog', key: 3 },
  ],
  assistant: 'Lead',
  fallback: 'p-garden',
  world,
};
const matrix = { kind: 'navigate', to: { kind: 'page', page: PAGES.find((p) => p.id === 'matrix') } };

test('"open the matrix" shows the Do line, and Enter gives run with the navigate action', () => {
  const d = { text: 'open the matrix', target: ASSISTANT };
  assert.equal(doLine(d, said), 'Do: Open Matrix · ⌥↩ sends it as a message');
  assert.deepEqual(keyAction(key('Enter'), d, said), { do: 'run', action: matrix, text: 'open the matrix', open: false });
  // Dictated, with a capital and a full stop, it reads the same; ⌘Enter runs it too.
  assert.deepEqual(keyAction(key('Enter', { metaKey: true }), { ...d, text: 'Open the matrix.' }, said), { do: 'run', action: matrix, text: 'Open the matrix.', open: true });
});

test('⌥Enter on a command sends the text as a message, as Enter did before', () => {
  const d = { text: 'open the matrix', target: ASSISTANT };
  assert.deepEqual(keyAction(key('Enter', { altKey: true }), d, said), {
    do: 'send',
    text: 'open the matrix',
    route: { to: 'assistant', line: 'Sends to Lead.' },
    open: false,
    exact: true,
  });
  assert.equal(keyAction(key('Enter', { altKey: true, metaKey: true }), d, said).open, true);
});

test('"fix the login redirect" with garden picked sends to garden, as today', () => {
  const d = typed('@garden fix the login redirect', { text: '', target: ASSISTANT }, said);
  assert.equal(doLine(d, said), null, 'no Do line: the route line shows');
  assert.deepEqual(keyAction(key('Enter'), d, said), {
    do: 'send',
    text: 'fix the login redirect',
    route: { to: 'project', id: 'p-garden', line: 'Starts a task in garden.', fellBack: false },
    open: false,
  });
});

test('a command after an @project pick still reads as one', () => {
  const d = typed('@blog tell the blog thread to run the tests', { text: '', target: ASSISTANT }, said);
  assert.equal(keyAction(key('Enter'), d, said).do, 'run');
  assert.equal(keyAction(key('Enter'), d, said).action.kind, 'sendToThread');
});

test('"archive old docs" needs two Enters, and typing or Esc in between resets it', () => {
  const d = { text: 'archive old docs', target: ASSISTANT };
  assert.equal(doLine(d, said), 'Do: Archive Old docs · ↩ twice · ⌥↩ sends it as a message');
  const first = keyAction(key('Enter'), d, said);
  assert.equal(first.do, 'draft', 'the first Enter only arms it');
  assert.equal(first.draft.armed, true);
  assert.equal(doLine(first.draft, said), 'Archive Old docs? ↩ to confirm · Esc to cancel');
  assert.deepEqual(keyAction(key('Enter'), first.draft, said), {
    do: 'run',
    action: { kind: 'archive', thread: 't-docs', threadName: 'Old docs' },
    text: 'archive old docs',
    open: false,
  });
  // Typing disarms it; Esc disarms it and keeps the box open.
  assert.equal(typed('archive old docs ', first.draft, said).armed, undefined);
  assert.deepEqual(keyAction(key('Escape'), first.draft, said), { do: 'draft', draft: d });
});

test('"open login" lists the threads it matches, and Enter hands it to ⌘K', () => {
  const d = { text: 'open login', target: ASSISTANT };
  assert.equal(doLine(d, said), '2 threads match “login”: Login fix · Login copy · ↩ picks in ⌘K');
  assert.deepEqual(keyAction(key('Enter'), d, said), { do: 'palette', text: 'open login' });
});

test('text that isn\'t a command goes as a message; a verb whose target isn\'t there says so over where it goes', () => {
  const d = { text: 'what is left on the release?', target: ASSISTANT };
  assert.equal(doLine(d, said), null);
  assert.equal(keyAction(key('Enter'), d, said).do, 'send');
  // A question isn't a command that found nothing.
  assert.equal(doLine({ text: 'show me the failing tests', target: ASSISTANT }, said), null);
  const m = { text: 'open the failing tests', target: ASSISTANT };
  assert.equal(doLine(m, said), 'No project or thread matches “failing tests”. Sends to Lead.');
  assert.equal(keyAction(key('Enter'), m, said).do, 'send');
  // A message of more than one line is a message, and no world (an older main window) reads nothing.
  assert.equal(doLine({ text: 'open the matrix\nand then', target: ASSISTANT }, said), null);
  assert.equal(doLine({ text: 'open the matrix', target: ASSISTANT }, targets), null);
});

test('a do send whose thread was archived since the box opened isn\'t ok, and says Old docs is gone', () => {
  const archive = { kind: 'archive', thread: 't-docs', threadName: 'Old docs' };
  const now = { ...world, threads: world.threads.filter((t) => t.id !== 't-docs'), openThread: null };
  assert.deepEqual(resolveDo(archive, now), { ok: false, note: 'Old docs is gone' });
  assert.deepEqual(resolveDo({ kind: 'navigate', to: { kind: 'thread', id: 't-docs', name: 'Old docs' } }, now), { ok: false, note: 'Old docs is gone' });
  assert.deepEqual(resolveDo({ kind: 'startTask', project: 'p-gone', projectName: 'shed', brief: 'x' }, now), { ok: false, note: 'shed is gone' });
  // Still there: read again, so a rename or a turn started since shows.
  const busy = { ...world, threads: world.threads.map((t) => (t.id === 't-redesign' ? { ...t, name: 'Blog v2', busy: true } : t)) };
  assert.deepEqual(resolveDo({ kind: 'sendToThread', thread: 't-redesign', threadName: 'Blog redesign', text: 'run the tests', busy: false }, busy), {
    ok: true,
    action: { kind: 'sendToThread', thread: 't-redesign', threadName: 'Blog v2', text: 'run the tests', busy: true },
  });
  assert.deepEqual(resolveDo(matrix, now), { ok: true, action: matrix });
});

test('the note the box shows says what was done, also when the main window had nothing to say', () => {
  assert.equal(quickNote({ kind: 'navigate', to: { kind: 'project', id: 'p-garden', name: 'garden' } }, { ok: true, note: null }, world), 'Opened garden');
  assert.equal(quickNote(matrix, { ok: true, note: null }, world), 'Opened Matrix');
  assert.equal(quickNote({ kind: 'markDone', thread: 't-docs', threadName: 'Old docs' }, { ok: true, note: null }, world), 'Marked Old docs done');
  assert.equal(quickNote({ kind: 'markDone', thread: 't-docs', threadName: 'Old docs' }, { ok: false, note: null }, world), 'Couldn\'t mark Old docs done');
  assert.equal(quickNote(matrix, { ok: true, note: 'Told Blog redesign: run the tests' }, world), 'Told Blog redesign: run the tests');
});

test('the top lead asked for by name gets it, not the assistant', () => {
  const t = { projects: [], assistant: 'Assistant', fallback: null, lead: true };
  for (const text of ["Ask the top lead what's next", 'tell the lead 1 A']) assert.equal(routeOf(ASSISTANT, t, text).to, 'lead', text);
  assert.equal(routeOf(ASSISTANT, { ...t, lead: false }, 'ask the top lead what is next').to, 'nowhere');
  assert.equal(routeOf(ASSISTANT, t, 'what did the lead say').to, 'assistant');
});

test('the assistant by name in Quick entry is its chat, its settings or a message, never a missing thread', () => {
  const t = { projects: [], assistant: 'Assistant', fallback: null, lead: true, world: { threads: [], projects: [], pages: [], settings: [] } };
  const enter = { key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  const go = (text, e = enter) => keyAction(e, { text, target: ASSISTANT }, t);
  assert.deepEqual([go('open the assistant').route.to, go('open the assistant').route.what], ['open', 'assistant']);
  assert.equal(go('restart the assistant').route.what, 'settings');
  assert.equal(go('thanks').route.to, 'nowhere');
  assert.equal(go('tell the assistant to check e2e').route.to, 'assistant');
  assert.equal(go('tell the lead to check e2e').route.to, 'lead');
  // ⌥↩ sends the words as they are.
  assert.deepEqual([go('open the assistant', { ...enter, altKey: true }).route.to, go('open the assistant', { ...enter, altKey: true }).exact], ['assistant', true]);
});

test('"in storefront, …" to the assistant starts a task there, as it does from the pet', () => {
  const t = { projects: [{ id: 's', name: 'storefront', key: 1 }, { id: 'm', name: 'marketing-site', key: 2 }], assistant: 'Assistant', fallback: 's' };
  const to = (text) => {
    const r = routeOf(ASSISTANT, t, text);
    return [r.to, r.id, r.text];
  };
  assert.deepEqual(to('In storefront, fix the badge'), ['project', 's', 'fix the badge']);
  assert.deepEqual(to('marketing site: new hero'), ['project', 'm', 'new hero']);
  // One that only mentions it is still the assistant's, and ⌥↩ sends any of them to it.
  for (const text of ["what's failing in storefront?", 'merge the storefront PR', 'in a minute, check the build']) assert.equal(to(text)[0], 'assistant', text);
  const sent = keyAction(key('Enter', { altKey: true }), { text: 'in storefront, fix the badge', target: ASSISTANT }, t);
  assert.deepEqual([sent.route.to, sent.exact], ['assistant', true]);
  // A project picked by hand takes the words as they are.
  assert.equal(routeOf({ kind: 'project', id: 'm' }, t, 'in storefront, fix the badge').id, 'm');
  // With pc away a task can still start.
  assert.equal(routeOf(ASSISTANT, { ...t, assistant: null, away: 'pc' }, 'in storefront, fix the badge').to, 'project');
});
