import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { escapeStep, rankSettings, scoreSetting } from '../src/nebula/settingsSearch.ts';
import { DEFAULTS_PAGE, HAND_ROWS, PROJECT_DEFAULT_ROWS, SHORTCUT_ROWS, SETTINGS_TABS } from '../src/nebula/settingsRows.ts';

const ids = (list) => list.map((e) => e.id);

// ---- ranking ----

test("a tab's name ranks above a row's label, which ranks above its hint, then its other words", () => {
  const entries = [
    { id: 'keyword', tab: 'General', label: 'Jobs to list', keywords: ['sound'] },
    { id: 'hint', tab: 'General', label: 'Sand', hint: 'A soft sound when a thread finishes' },
    { id: 'label', tab: 'Appearance', label: 'Sound volume' },
    { id: 'tab', tab: 'Sound', label: 'Anything' },
  ];
  assert.deepEqual(ids(rankSettings('sound', entries)), ['tab', 'label', 'hint', 'keyword']);
});

test('within a field the whole of it beats its start, which beats a word inside it', () => {
  const entries = [
    { id: 'inside', tab: 'General', label: 'The router' },
    { id: 'start', tab: 'General', label: 'Router command' },
    { id: 'whole', tab: 'General', label: 'Router' },
  ];
  assert.deepEqual(ids(rankSettings('ROUTER', entries)), ['whole', 'start', 'inside']);
});

test('every word has to start a word somewhere in the row, so "tag" skips "stage"', () => {
  const tagging = { id: 'tagger', tab: 'General', group: 'Dispatch', label: 'Thread tagging' };
  const stage = { id: 'stage', tab: 'General', label: 'Check before done', hint: 'in its stage' };
  assert.deepEqual(ids(rankSettings('tag', [stage, tagging])), ['tagger']);
  // Words spread over the group and the label still find it, below a field holding them all.
  assert.equal(scoreSetting('dispatch thread', tagging), 100);
  assert.equal(scoreSetting('dispatch budget', tagging), 0);
});

test('rows that score the same keep the order Settings shows them in', () => {
  const entries = [
    { id: 'b', tab: 'Sessions', label: 'Done sound' },
    { id: 'a', tab: 'Sessions', label: 'Feedback sound' },
  ];
  assert.deepEqual(ids(rankSettings('sessions', entries)), ['b', 'a']);
  assert.deepEqual(rankSettings('   ', entries), []);
});

test("the real index puts the row you name first: triage, the notes folder, a shortcut's keys", () => {
  const all = [...HAND_ROWS, ...SHORTCUT_ROWS];
  assert.equal(rankSettings('triage', all)[0].id, 'triage-on');
  assert.equal(rankSettings('obsidian', all)[0].id, 'notes-folder');
  assert.equal(rankSettings('cmd k', all)[0].id, 'shortcut:⌘K');
});

// ---- Escape ----

test('Escape closes what is nearest first: an overlay keeps it, then the list, the search, then Settings', () => {
  const at = { overlay: false, inField: false, listOpen: true, query: 'sound' };
  assert.equal(escapeStep({ ...at, overlay: true }), 'ignore');
  assert.equal(escapeStep({ ...at, inField: true }), 'ignore');
  assert.equal(escapeStep(at), 'close-list');
  assert.equal(escapeStep({ ...at, listOpen: false }), 'clear');
  assert.equal(escapeStep({ ...at, listOpen: false, query: '  ' }), 'close');
});

// ---- ids: every rendered row has one, and links name real rows ----

const SRC = new URL('../src/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SRC), 'utf8');
const components = readdirSync(new URL('components/', SRC)).filter((f) => f.endsWith('.tsx'));

/** Each row opened in the components: a `<Setting>` or a `shortcut`, as its file and opening tag. */
function rowTags() {
  const out = [];
  for (const f of components) {
    const text = read(`components/${f}`);
    for (const m of text.matchAll(/<Setting\b|className="shortcut"/g)) {
      // The tag runs to its first child: a row's own attributes hold no "<".
      out.push({ file: f, at: m.index, tag: text.slice(m.index, text.indexOf('<', m.index + 1)) });
    }
  }
  return out;
}

test('every setting and shortcut row in the components carries an id', () => {
  const tags = rowTags();
  assert.ok(tags.length >= 60, `found only ${tags.length} rows`);
  const bare = tags.filter((t) => !/(?:\bid|data-setting)=/.test(t.tag)).map((t) => `${t.file}: ${t.tag.slice(0, 60)}`);
  assert.deepEqual(bare, []);
  // The only ids not written out are the data rows' keys and the shortcuts'.
  const dynamic = tags.map((t) => t.tag.match(/(?:<Setting id|data-setting)=\{([^}]+)\}/)?.[1]).filter(Boolean).sort();
  assert.deepEqual(dynamic, ['row.key', 'shortcutId(k)']);
});

test('a setting row is made with <Setting>, so it can show it has changed', () => {
  const raw = components.flatMap((f) => [...read(`components/${f}`).matchAll(/className="setting(?: setting-stack)?"/g)].map(() => f));
  assert.deepEqual(raw, []);
});

test('each hand-written id is listed in the index once, rendered once, under its own label', () => {
  const all = [...HAND_ROWS, ...SHORTCUT_ROWS];
  assert.equal(new Set(ids(all)).size, all.length, 'ids repeat');
  for (const e of all) assert.ok(SETTINGS_TABS.includes(e.tab), `${e.id}: no tab ${e.tab}`);

  const written = new Map();
  for (const f of components) {
    const text = read(`components/${f}`);
    const spots = [...text.matchAll(/(?:<Setting id|data-setting)="([^"]+)"/g)];
    spots.forEach((m, i) => {
      const block = text.slice(m.index, spots[i + 1]?.index ?? m.index + 2000);
      assert.ok(!written.has(m[1]), `${m[1]} is rendered twice`);
      written.set(m[1], block);
    });
  }
  assert.deepEqual([...written.keys()].filter((id) => !HAND_ROWS.some((e) => e.id === id)), [], 'rendered but not in the index');
  assert.deepEqual(HAND_ROWS.filter((e) => !written.has(e.id)).map((e) => e.id), [], 'in the index but never rendered');
  for (const e of HAND_ROWS) {
    assert.ok(written.get(e.id).toLowerCase().includes(e.label.toLowerCase()), `${e.id}: "${e.label}" isn't in its row`);
    if (e.parent) assert.ok(HAND_ROWS.some((p) => p.id === e.parent), `${e.id}: no parent ${e.parent}`);
  }
});

test('every link into Settings names a row that is on the tab it opens', () => {
  const files = [
    ...components.map((f) => `components/${f}`),
    ...readdirSync(new URL('nebula/', SRC)).filter((f) => f.endsWith('.ts')).map((f) => `nebula/${f}`),
  ];
  const links = files.flatMap((f) =>
    [...read(f).matchAll(/\{ tab: "([^"]+)", row: "([^"]+)"(?:, project: [\w.]+)? \}/g)].map((m) => ({ f, tab: m[1], row: m[2] })),
  );
  // The triage queue, Automations, and the notices about a code editor, the
  // notes folder, an Open command, the tagging command and the capture hotkey.
  assert.ok(links.length >= 7, `found only ${links.length} links`);
  for (const l of links) {
    const e = HAND_ROWS.find((r) => r.id === l.row);
    assert.ok(e, `${l.f}: no row ${l.row}`);
    assert.equal(e.tab, l.tab, `${l.f}: ${l.row} is on ${e.tab}, not ${l.tab}`);
  }
});

// ---- opening Settings ----

test('openSettings opens the tab and row asked for, and the tab is where Settings opens next time', async () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
  const store = await import('../src/nebula/store.ts?open-settings');
  assert.equal(store.getState().settingsTab, 'Appearance');

  store.openSettings({ tab: 'Dispatch & automations', row: 'triage-on' });
  const first = store.getState().settingsRow;
  assert.equal(store.getState().view, 'settings');
  assert.equal(store.getState().settingsTab, 'Dispatch & automations');
  assert.equal(first.id, 'triage-on');
  // The same row asked for again is a new ask, so it's shown again.
  store.openSettings({ tab: 'Dispatch & automations', row: 'triage-on' });
  assert.notEqual(store.getState().settingsRow.n, first.n);
  // Without a tab it stays on the last one, and without a row nothing is tinted.
  store.openSettings();
  assert.equal(store.getState().settingsTab, 'Dispatch & automations');
  assert.equal(store.getState().settingsRow, null);

  assert.equal(saved.get('observatory.settingsTab'), 'Dispatch & automations');
  const again = await import('../src/nebula/store.ts?next-launch');
  assert.equal(again.getState().settingsTab, 'Dispatch & automations');
});

test("a link to a project's row opens that project's page; a default's row opens the defaults page", async () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
  const store = await import('../src/nebula/store.ts?project-pages');
  assert.equal(store.getState().settingsProject, null, 'the project you are in, until one is asked for');

  store.openSettings({ tab: 'Projects', row: 'project-permissions', project: 'p2' });
  assert.equal(store.getState().settingsProject, 'p2');
  assert.equal(store.getState().settingsRow.id, 'project-permissions');
  // From search or ⌘K a row comes without a project: a default's opens the defaults page...
  store.openSettings({ tab: 'Projects', row: 'care-default' });
  assert.equal(store.getState().settingsProject, DEFAULTS_PAGE);
  // ...and a project's row leaves it for the project you're in.
  store.openSettings({ tab: 'Projects', row: 'project-care' });
  assert.equal(store.getState().settingsProject, null);
  store.openSettings({ tab: 'Projects', project: 'p3' });
  store.openSettings({ tab: 'Projects', row: 'project-checks' });
  assert.equal(store.getState().settingsProject, 'p3', 'a page already open stays');
  store.openSettings({ tab: 'Agents', row: 'handoff' });
  assert.equal(store.getState().settingsProject, 'p3');
  // Home's plain folder has no checks or lead: those go to the project you're in.
  store.openSettings({ tab: 'Projects', project: 'folder:/Users/me/home' });
  store.openSettings({ tab: 'Projects', row: 'project-home' });
  assert.equal(store.getState().settingsProject, 'folder:/Users/me/home');
  store.openSettings({ tab: 'Projects', row: 'project-checks' });
  assert.equal(store.getState().settingsProject, null);
});

test('the rows on the defaults page are the ones listed as defaults, and every other Projects row is a project\'s', () => {
  const projects = HAND_ROWS.filter((e) => e.tab === 'Projects');
  assert.deepEqual(projects.filter((e) => !e.id.startsWith('project-')).map((e) => e.id), PROJECT_DEFAULT_ROWS);
});

test("a project's own row is placed under its project in the list of matches, the defaults under Projects", async () => {
  const { projectRowPlace } = await import('../src/nebula/settingsRows.ts');
  const own = { id: 'project-permissions', tab: 'Projects', group: 'Permissions and checks' };
  assert.equal(projectRowPlace(own, 'storefront'), 'storefront › Permissions and checks');
  assert.equal(projectRowPlace(own, undefined), null);
  assert.equal(projectRowPlace({ id: 'permissions-default', tab: 'Projects', group: 'Defaults for every project' }, 'storefront'), null);
  assert.equal(projectRowPlace({ id: 'projects-folder', tab: 'Projects', group: 'Defaults for every project' }, 'storefront'), null);
  assert.equal(projectRowPlace({ id: 'review-on', tab: 'Dispatch & automations', group: 'Finished work' }, 'storefront'), null);
});
