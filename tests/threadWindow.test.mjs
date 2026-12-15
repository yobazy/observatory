import test from 'node:test';
import assert from 'node:assert/strict';
import { threadWindow } from '../src/nebula/threadWindow.ts';

const peers = [{ name: 'pc', url: 'https://pc.example.ts.net:7443' }];

test("a thread on another machine opens on that machine's page", () => {
  assert.deepEqual(threadWindow('pc', peers, null, 'mac'), { kind: 'machine', name: 'pc', url: 'https://pc.example.ts.net:7443' });
});

test("a thread on this Mac opens on this Mac's own page when it serves one", () => {
  assert.deepEqual(threadWindow(null, peers, 'mac.example.ts.net:8443', 'studio'), { kind: 'machine', name: 'studio', url: 'https://mac.example.ts.net:8443' });
});

test('without a page to open, the thread opens here, and says why', () => {
  assert.deepEqual(threadWindow(null, peers, null, 'mac'), {
    kind: 'here',
    why: "a thread on this Mac gets its own window when This Mac's server is on (Settings › Machines)",
  });
  assert.deepEqual(threadWindow('studio', peers, 'mac.example.ts.net', 'mac'), { kind: 'here', why: "studio isn't in Settings › Machines any more" });
});
