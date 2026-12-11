import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMachine, editingAfterRemove, machineList, migrateMachines, normalizeAddress, parsePeer, parsePeers, peersText } from '../src/nebula/machines.ts';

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

test('the old text pref takes one per line or comma and skips the bad ones', () => {
  const text = 'pc=https://pc.ts.net:7443\n\nnope, studio=https://studio.ts.net';
  assert.deepEqual(parsePeers(text).map((p) => p.name), ['pc', 'studio']);
  assert.deepEqual(parsePeers(undefined), []);
});

test('the old text pref is copied into the list once, and kept for older builds', () => {
  const prefs = { machines: 'pc=https://pc.example.ts.net:7443' };
  assert.deepEqual(migrateMachines(prefs), { machineList: [{ name: 'pc', url: 'https://pc.example.ts.net:7443' }] });
  assert.deepEqual(machineList(prefs), [{ name: 'pc', url: 'https://pc.example.ts.net:7443' }]);
  // Once the list exists it wins, and nothing moves again.
  const both = { machines: 'pc=https://old.example.ts.net', machineList: [{ name: 'studio', url: 'https://studio.example.ts.net' }] };
  assert.equal(migrateMachines(both), null);
  assert.deepEqual(machineList(both).map((p) => p.name), ['studio']);
  assert.equal(migrateMachines({ machineList: [] }), null);
  assert.equal(migrateMachines({}), null);
});

test('the list is written back as the old text, which reads as the same list', () => {
  const list = [{ name: 'pc', url: 'https://pc.example.ts.net:7443' }, { name: 'studio', url: 'http://100.1.2.3:7420' }];
  assert.equal(peersText(list), 'pc=https://pc.example.ts.net:7443\nstudio=http://100.1.2.3:7420');
  assert.deepEqual(parsePeers(peersText(list)), list);
  assert.equal(peersText([]), '');
});

test('a hand-edited list with entries that are not machines skips them instead of throwing', () => {
  const machineList_ = [null, 'pc', 7, [], { name: 'a' }, { name: 'b', url: 42 }, { name: 3, url: 'https://n.example.ts.net' }, { name: 'pc', url: 'https://pc.example.ts.net' }];
  assert.deepEqual(machineList({ machineList: machineList_ }), [{ name: 'pc', url: 'https://pc.example.ts.net' }]);
  // Not a list at all: fall back to the old text.
  assert.deepEqual(machineList({ machineList: { pc: 'x' }, machines: 'pc=https://pc.example.ts.net' }).map((p) => p.name), ['pc']);
});

test('a list entry that is not a bare http(s) address is never shown', () => {
  const prefs = { machineList: [{ name: 'pc', url: 'https://pc.example.ts.net' }, { name: 'x', url: 'file:///etc/passwd' }, { name: '', url: 'https://a.example.ts.net' }] };
  assert.deepEqual(machineList(prefs).map((p) => p.name), ['pc']);
});

test('a typed address gets https:// when it has no scheme, and loses its trailing slash', () => {
  assert.equal(normalizeAddress(' pc.example.ts.net:7443/ '), 'https://pc.example.ts.net:7443');
  assert.equal(normalizeAddress('http://127.0.0.1:7420'), 'http://127.0.0.1:7420');
  assert.equal(normalizeAddress('ftp://pc.example.ts.net'), 'ftp://pc.example.ts.net');
  assert.equal(normalizeAddress('  '), '');
});

test('removing a row keeps an open form on the machine it was opened for', () => {
  // Editing the third of four, and the first goes: it's now the second.
  assert.equal(editingAfterRemove(2, 0), 1);
  assert.equal(editingAfterRemove(2, 3), 2);
  assert.equal(editingAfterRemove(2, 2), null);
  assert.equal(editingAfterRemove('new', 0), 'new');
  assert.equal(editingAfterRemove(null, 0), null);
});

test('the Add machine form refuses a missing name, a bad address and duplicates', () => {
  const list = [
    { name: 'pc', url: 'https://pc.example.ts.net:7443' },
    { name: 'studio', url: 'https://studio.example.ts.net:7443' },
  ];
  const err = (draft, editing = null, here) => {
    const r = checkMachine(draft, list, editing, here);
    return 'error' in r ? `${r.error.field}: ${r.error.text}` : null;
  };
  assert.equal(err({ name: ' ', url: 'https://a.example.ts.net' }), 'name: Give it a name.');
  assert.equal(err({ name: 'a=b', url: 'https://a.example.ts.net' }), "name: A name can't have = or , in it.");
  assert.equal(err({ name: 'x'.repeat(41), url: 'https://a.example.ts.net' }), 'name: Keep the name to 40 characters.');
  assert.equal(err({ name: 'PC', url: 'https://a.example.ts.net' }), "name: There's already a machine called pc.");
  assert.equal(err({ name: 'mac', url: 'https://a.example.ts.net' }, null, 'Mac'), "name: That's this machine's own name.");
  assert.equal(
    err({ name: 'mini', url: 'https://a.example.ts.net/path' }),
    'url: Write the address as https://host:port, such as https://pc.example.ts.net:7443.',
  );
  assert.equal(err({ name: 'mini', url: 'javascript:alert(1)' }), 'url: Write the address as https://host:port, such as https://pc.example.ts.net:7443.');
  assert.equal(err({ name: 'mini', url: 'PC.example.ts.net:7443' }), 'url: pc already has that address.');
  // Editing pc may keep its own name and address.
  assert.deepEqual(checkMachine({ name: 'pc', url: 'pc.example.ts.net:7443/' }, list, 0), {
    peer: { name: 'pc', url: 'https://pc.example.ts.net:7443' },
  });
  // But not take studio's.
  assert.equal(err({ name: 'studio', url: 'https://pc.example.ts.net:7443' }, 0), "name: There's already a machine called studio.");
});
