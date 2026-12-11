import test from 'node:test';
import assert from 'node:assert/strict';
import { badPeers, parsePeer, parsePeers } from '../src/nebula/machines.ts';

test('a peer is a name and an http(s) address, trailing slash dropped', () => {
  assert.deepEqual(parsePeer('pc=https://pc.example.ts.net:7443/'), { name: 'pc', url: 'https://pc.example.ts.net:7443' });
  assert.deepEqual(parsePeer(' pc = http://100.1.2.3:7420 '), { name: 'pc', url: 'http://100.1.2.3:7420' });
});

test('anything but a bare http(s) host is refused, as serve/machines.rs does', () => {
  for (const bad of [
    'https://pc.example.ts.net',
    '=https://pc.example.ts.net',
    'pc=javascript:alert(1)',
    'pc=https://evil.com/x',
    'pc=https://me@evil.com',
    'pc=https://',
    'pc=file:///etc/passwd',
  ]) assert.equal(parsePeer(bad), null, bad);
});

test('the pref takes one per line or comma and skips the bad ones', () => {
  const text = 'pc=https://pc.ts.net:7443\n\nnope, studio=https://studio.ts.net';
  assert.deepEqual(parsePeers(text).map((p) => p.name), ['pc', 'studio']);
  assert.deepEqual(badPeers(text), ['nope']);
  assert.deepEqual(parsePeers(undefined), []);
});
