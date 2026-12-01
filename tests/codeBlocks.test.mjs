import test from 'node:test';
import assert from 'node:assert/strict';
import { INERT_HEAD, isHtmlBlock, languageLabel } from '../src/nebula/codeBlocks.ts';

test('a code block header names its language', () => {
  assert.equal(languageLabel('ts'), 'TypeScript');
  assert.equal(languageLabel('TSX'), 'TSX');
  assert.equal(languageLabel(' sh '), 'Shell');
  assert.equal(languageLabel('yml'), 'YAML');
  assert.equal(languageLabel('elixir'), 'elixir', 'one it does not know, as written');
});

test('only an HTML block gets a preview', () => {
  assert.equal(isHtmlBlock('html'), true);
  assert.equal(isHtmlBlock('HTML'), true);
  assert.equal(isHtmlBlock('xml'), false);
  assert.equal(isHtmlBlock(''), false);
});

test('an HTML preview runs nothing and fetches nothing', () => {
  assert.match(INERT_HEAD, /default-src 'none'/);
  assert.doesNotMatch(INERT_HEAD, /script-src/);
});
