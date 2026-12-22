import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { localUrls, remember, served, sameServed, portOf, KEEP, machineHost, atHost, portsByMachine, localOnlyOn, localOnlyNote } =
  await import('../src/nebula/serving.ts');

test('addresses come out once each, in the order last printed', () => {
  const text = 'Started on http://localhost:3000\nmoved: now on http://localhost:5174/ .\nback on http://localhost:3000';
  assert.deepEqual(localUrls(text), ['http://localhost:5174/', 'http://localhost:3000']);
});

test('prose without a scheme counts when it names a port', () => {
  assert.deepEqual(localUrls("It's up on localhost:4321."), ['http://localhost:4321']);
  assert.deepEqual(localUrls('bound to 0.0.0.0:8080'), ['http://localhost:8080']);
  assert.deepEqual(localUrls('edit /etc/hosts for localhost'), []);
  assert.deepEqual(localUrls('ssh git@localhost:22'), []);
  assert.deepEqual(localUrls('see https://example.com/localhost:3000'), []);
});

test('words Claude Code places with cursor moves stay apart', () => {
  const screen = '\x1b[39mup\x1b[8Gat\x1b[11Glocalhost:5173\r\x1b[1B\x1b[Kand\x1b[5Gmore';
  assert.deepEqual(localUrls(screen), ['http://localhost:5173']);
  // As Claude Code drew it.
  const drawn = ';255m⏺\x1b[3G\x1b[39mOnce\x1b[8Gmore,\x1b[14Gthe\x1b[18Gtest\x1b[23Gaddress:\x1b[32Ghttp://127.0.0.1:4321\r\x1b[1B\x1b[K\r\x1b[1B';
  assert.deepEqual(localUrls(drawn), ['http://127.0.0.1:4321']);
});

test('an agent keeps its last few addresses, newest last', () => {
  assert.deepEqual(remember(['a', 'b'], ['a', 'c']), ['b', 'a', 'c']);
  const many = Array.from({ length: KEEP + 2 }, (_, i) => `u${i}`);
  assert.equal(remember([], many).length, KEEP);
  assert.equal(remember([], many).at(-1), `u${KEEP + 1}`);
});

test('every address that answers is shown, newest first', () => {
  // A live server, a second one, then an example written in prose after them.
  const found = ['http://127.0.0.1:4321', 'http://localhost:3000', 'http://localhost:5173'];
  assert.deepEqual(served(found, new Set([4321, 3000])), [
    { url: 'http://localhost:3000', live: true },
    { url: 'http://127.0.0.1:4321', live: true },
  ]);
});

test('a server that stops is greyed, an address that never answered never shows', () => {
  const found = ['http://localhost:3000', 'http://localhost:5173'];
  assert.deepEqual(served(found, new Set()), []);
  const before = [{ url: 'http://localhost:3000', live: true }];
  assert.deepEqual(served(found, new Set([5173]), before), [
    { url: 'http://localhost:5173', live: true },
    { url: 'http://localhost:3000', live: false },
  ]);
});

test('the same addresses in the same state are the same list', () => {
  const a = [{ url: 'http://localhost:3000', live: true }];
  assert.equal(sameServed(a, [{ ...a[0] }]), true);
  assert.equal(sameServed(a, [{ ...a[0], live: false }]), false);
  assert.equal(sameServed(a, []), false);
});

test('the port is the one in the address, else the scheme’s', () => {
  assert.equal(portOf('http://localhost:5173/'), 5173);
  assert.equal(portOf('http://localhost/'), 80);
  assert.equal(portOf('https://localhost'), 443);
});

const peers = [
  { name: 'pc', url: 'https://pc.example.ts.net:7443' },
  { name: 'box', url: 'http://box' },
];

test("another machine's dev servers open at the host its Observatory address names", () => {
  assert.equal(machineHost(peers, 'pc'), 'pc.example.ts.net');
  assert.equal(machineHost(peers, 'box'), 'box');
  assert.equal(machineHost(peers, 'gone'), null);
  assert.equal(atHost('http://localhost:5173/', 'pc.example.ts.net'), 'http://pc.example.ts.net:5173/');
  assert.equal(atHost('http://127.0.0.1:4321/cart?x=1', 'pc.example.ts.net'), 'http://pc.example.ts.net:4321/cart?x=1');
  assert.equal(atHost('https://localhost', 'box'), 'https://box');
  // A link clicked in pc's terminal keeps its brackets until here.
  assert.equal(atHost('http://[::1]:5173/', 'pc.example.ts.net'), 'http://pc.example.ts.net:5173/');
  assert.equal(atHost('http://[::]:3000/x', 'pc.example.ts.net'), 'http://pc.example.ts.net:3000/x');
});

test("a link to anywhere but that machine's localhost keeps its own address", () => {
  for (const url of ['https://claude.ai/artifact/6Gt', 'https://github.com/a/b?x=http://localhost:3000', 'http://localhost.example.com/', 'http://192.168.1.4:8080/', 'https://box.example.ts.net:8443/x']) {
    assert.equal(atHost(url, 'pc.example.ts.net'), url);
  }
  assert.equal(atHost('http://shop.localhost:3000/', 'pc.example.ts.net'), 'http://pc.example.ts.net:3000/');
});

test("each machine's ports are asked of that machine, once each", () => {
  const found = [
    ['a1', ['http://localhost:3000', 'http://localhost:5173']],
    ['pc-a1', ['http://pc.example.ts.net:5173/']],
    ['pc-t1', ['http://pc.example.ts.net:5173/', 'http://pc.example.ts.net:8080/']],
  ];
  const byMachine = portsByMachine(found, { 'pc-a1': 'pc', 'pc-t1': 'pc' });
  assert.deepEqual([...byMachine], [
    [null, [3000, 5173]],
    ['pc', [5173, 8080]],
  ]);
});

test('a server on 127.0.0.1 alone on pc gets the note; one on every address or on this Mac does not', () => {
  const s = {
    machineOf: { 'pc-a1': 'pc', 'pc-a2': 'pc' },
    machinePorts: {
      pc: {
        4321: { port: 4321, open: true, loopback_only: true },
        5173: { port: 5173, open: true, loopback_only: false },
        3000: { port: 3000, open: true, loopback_only: null },
      },
    },
  };
  assert.equal(localOnlyOn(s, 'pc-a1', 'http://pc.example.ts.net:4321/'), 'pc');
  assert.equal(localOnlyOn(s, 'pc-a2', 'http://pc.example.ts.net:5173/'), null);
  // Can't tell (no /proc on that machine): no note.
  assert.equal(localOnlyOn(s, 'pc-a2', 'http://pc.example.ts.net:3000/'), null);
  // This Mac's own thread on the same port.
  assert.equal(localOnlyOn(s, 'a1', 'http://localhost:4321/'), null);
  assert.equal(
    localOnlyNote('pc'),
    'Only pc can open this: it listens on 127.0.0.1 there. Start it with --host, or bind it to 0.0.0.0.',
  );
});
