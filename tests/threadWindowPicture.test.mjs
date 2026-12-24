// A picture taken in a thread's own window is of that window.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '?view=thread&thread=T1' };
const { pictureOf } = await import('../src/nebula/markup.ts');
const el = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 300, height: 200 }) };

test("marking up what a thread's window shows takes that window, not the main one", () => {
  assert.deepEqual(pictureOf(el), { label: 'thread-T1', rect: { x: 10, y: 20, w: 300, h: 200 } });
});

test("a browser tab's page is taken by its own label", () => {
  assert.deepEqual(pictureOf('browser-3'), { label: 'browser-3', rect: null });
});
