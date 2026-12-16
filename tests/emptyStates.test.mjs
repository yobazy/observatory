import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Every empty state in the app (Marks.tsx Empty), read from its call site:
// an icon, one sentence on what goes there, and a button where there's a
// next step. The places with nothing to start are listed below with why.

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

/** What a placeholder in a line (a branch, a search, a tab's name) holds at
 *  its usual longest. */
const STAND_IN = 20;

/** Empty states with no next step, by file and the line's first sentence,
 *  and why. */
const NO_ACTION = {
  'components/Usage.tsx|No usage in this range': 'the range picker sits right above',
  'components/Usage.tsx|No tasks in this range': 'the range picker sits right above',
  'components/MapView.tsx|No traffic yet': 'agents talk to each other on their own',
  'components/InspectorTabs.tsx|The main checkout has no pull request': 'a PR needs a branch of its own',
  'components/InspectorTabs.tsx|No pull request yet': 'the branch line under it has the push and PR buttons',
  'components/Inspector.tsx|No thread open': 'a thread opens from the list beside it',
  'components/InspectorThread.tsx|No thread open': 'a thread opens from the list beside it',
  'components/InspectorThread.tsx|No plan yet': 'the thread keeps its own todo list',
  'components/InboxKeys.tsx|Nothing waits on you': 'questions come from threads, not from here',
  'components/Uncommitted.tsx|Everything is committed': 'good news: nothing to do',
};

function tsxFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? tsxFiles(join(dir, d.name)) : d.name.endsWith('.tsx') ? [join(dir, d.name)] : [],
  );
}

/** Each `<Empty …>` in the app, with its props as written. */
function emptyCalls() {
  const calls = [];
  for (const path of tsxFiles(SRC)) {
    const text = readFileSync(path, 'utf8');
    if (!text.includes('<Empty')) continue;
    const file = relative(SRC, path);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node) => {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'Empty') {
        const props = new Map();
        for (const a of node.attributes.properties) {
          if (!ts.isJsxAttribute(a)) continue;
          const init = a.initializer;
          props.set(a.name.getText(source), !init ? true : ts.isJsxExpression(init) ? init.expression : init);
        }
        props.set('line', branchesOf(props.get('line'), source));
        const at = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        calls.push({ file, where: `${file}:${at}`, props });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return calls;
}

/** A line's possible values: the expression itself, or for a lookup in a
 *  const object in the same file (`EMPTY[tab]`), every value it holds. */
function branchesOf(node, source) {
  if (!node || node === true || !ts.isElementAccessExpression(node) || !ts.isIdentifier(node.expression)) return [node];
  const name = node.expression.text;
  let values = null;
  const find = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
      values = n.initializer.properties.filter(ts.isPropertyAssignment).map((p) => p.initializer);
    }
    ts.forEachChild(n, find);
  };
  find(source);
  return values ?? [node];
}

const strip = (node) => (ts.isParenthesizedExpression(node) ? strip(node.expression) : node);

/** The most characters a line can come to, over every branch it can take. */
function longest(node) {
  node = strip(node);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.length;
  if (ts.isTemplateExpression(node)) return node.templateSpans.reduce((n, s) => n + longest(s.expression) + s.literal.text.length, node.head.text.length);
  if (ts.isConditionalExpression(node)) return Math.max(longest(node.whenTrue), longest(node.whenFalse));
  return STAND_IN;
}

/** How each branch of a line ends: its last character, or "?" when a
 *  placeholder ends it. */
function endings(node) {
  node = strip(node);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text.at(-1) ?? ''];
  if (ts.isTemplateExpression(node)) {
    const last = node.templateSpans.at(-1);
    return last.literal.text ? [last.literal.text.at(-1)] : endings(last.expression);
  }
  if (ts.isConditionalExpression(node)) return [...endings(node.whenTrue), ...endings(node.whenFalse)];
  return ['?'];
}

/** A line's first sentence, as its words start (the true branch's, for a choice). */
function lead(node) {
  node = strip(node);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.split('. ')[0];
  if (ts.isTemplateExpression(node)) return node.head.text.split('. ')[0];
  if (ts.isConditionalExpression(node)) return lead(node.whenTrue);
  return '';
}

const calls = emptyCalls();
const placed = calls.filter((c) => !c.props.has('slot'));

const most = (line) => Math.max(...line.map(longest));

test('every Empty call has a line under 100 characters, written as one sentence that ends', () => {
  const long = calls.filter((c) => most(c.props.get('line')) >= 100).map((c) => `${c.where} (${most(c.props.get('line'))})`);
  assert.deepEqual(long, []);
  const unended = calls.filter((c) => c.props.get('line').flatMap(endings).some((e) => e !== '.' && e !== '…')).map((c) => c.where);
  assert.deepEqual(unended, []);
});

test("every Empty call leads with its page's icon, except a board column's card-sized slot", () => {
  assert.deepEqual(placed.filter((c) => !c.props.has('icon')).map((c) => c.where), []);
});

test('every Empty call has a button to start, unless it is listed with why there is none', () => {
  const missing = placed.filter((c) => !c.props.has('action') && !NO_ACTION[`${c.file}|${lead(c.props.get('line')[0])}`]);
  assert.deepEqual(missing.map((c) => `${c.where} ${c.file}|${lead(c.props.get('line')[0])}`), []);
  // The list holds only places that are there and have no button.
  const bare = new Set(placed.filter((c) => !c.props.has('action')).map((c) => `${c.file}|${lead(c.props.get('line')[0])}`));
  assert.deepEqual(Object.keys(NO_ACTION).filter((k) => !bare.has(k)), []);
});
