import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCells, numberOf, parseSheet } from '../src/nebula/csv.ts';

test('a CSV reads into a header and rows, short rows padded', () => {
  const s = parseSheet('sku,name,price\nM1,"Monstera, medium",48\nF2,Fiddle leaf fig\n', '/a/plants.csv');
  assert.deepEqual(s.header, ['sku', 'name', 'price']);
  assert.deepEqual(s.rows, [['M1', 'Monstera, medium', '48'], ['F2', 'Fiddle leaf fig', '']]);
  assert.deepEqual(s.numeric, [false, false, true]);
  assert.equal(s.more, 0);
});

test('a TSV splits on tabs, and a missing heading gets a name', () => {
  const s = parseSheet('a\t\n1\t2\n', '/a/x.tsv');
  assert.deepEqual(s.header, ['a', 'Column 2']);
  assert.deepEqual(s.rows, [['1', '2']]);
});

test('money and percentages count as numbers, and sort as them', () => {
  assert.equal(numberOf('$1,200.50'), 1200.5);
  const s = parseSheet('cost,share\n"$1,200.50",12%\n$86,3%\n', '/a/c.csv');
  assert.deepEqual(s.numeric, [true, true]);
  assert.ok(compareCells('$86', '$1,200.50', true) < 0);
  assert.ok(compareCells('item 2', 'item 10', false) < 0, 'text sorts digits as numbers');
});

test('a huge file shows the first rows and says how many more', () => {
  const body = Array.from({ length: 5010 }, (_, i) => `${i},x`).join('\n');
  const s = parseSheet(`n,v\n${body}`, '/a/big.csv');
  assert.equal(s.rows.length, 5000);
  assert.equal(s.more, 10);
});
