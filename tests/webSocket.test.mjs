import test from 'node:test';
import assert from 'node:assert/strict';
import { hubSocket, socketUrl } from '../src/web/socket.ts';
import { fakeHub } from './fixtures/fakeHub.mjs';

const until = async (check, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test("a machine's page address gives its socket's", () => {
  assert.equal(socketUrl('https://pc.example.ts.net:7443'), 'wss://pc.example.ts.net:7443/ws');
  assert.equal(socketUrl('http://127.0.0.1:7420/'), 'ws://127.0.0.1:7420/ws');
});

test('requests get their answers or errors, and events reach listeners', async () => {
  const hub = await fakeHub((cmd, args, client) => {
    if (cmd === 'connect') {
      client.emit('nebula://event', { Snapshot: { projects: [], worktrees: [], agents: [], terminals: [] } });
      return { ok: 4242 };
    }
    if (cmd === 'git_status') return { err: `no checkout at ${args.path}` };
    return { ok: 'pong' };
  });
  let opened = 0;
  const events = [];
  const s = hubSocket(hub.url, { name: 'pc', eager: true, onOpen: () => opened++ });
  s.listen('nebula://event', (e) => events.push(e.payload));
  assert.equal(await s.invoke('connect'), 4242);
  await assert.rejects(s.invoke('git_status', { path: '/x' }), (e) => e === 'no checkout at /x');
  await until(() => events.length === 1);
  assert.ok('Snapshot' in events[0]);
  assert.equal(opened, 1);
  s.close();
  await hub.close();
});

test("a dropped socket fails what's waiting, says the link went, and comes back on its own", async () => {
  let hold = null;
  const hub = await fakeHub((cmd) => (cmd === 'slow' ? new Promise((r) => (hold = r)) : { ok: 'pong' }));
  let opened = 0;
  const links = [];
  const s = hubSocket(hub.url, { name: 'pc', eager: true, onOpen: () => opened++ });
  s.listen('nebula://link', (e) => links.push(e.payload));
  await until(() => opened === 1);
  const slow = s.invoke('slow');
  await until(() => hold !== null);
  hub.dropAll();
  await assert.rejects(slow, (e) => e === 'Lost the connection to Observatory on pc.');
  assert.deepEqual(links, [{ state: 'disconnected', reason: 'Lost the connection to Observatory on pc.' }]);
  await until(() => opened === 2);
  assert.equal(await s.invoke('ping'), 'pong');
  s.close();
  await hub.close();
});

test('a machine that is down is tried again, and closing stops it for good', async () => {
  const hub = await fakeHub(() => ({ ok: 'pong' }));
  const url = hub.url;
  await hub.close();
  const links = [];
  const s = hubSocket(url, { name: 'pc', eager: true });
  s.listen('nebula://link', (e) => links.push(e.payload.state));
  await until(() => links.length >= 2);
  s.close();
  const n = links.length;
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(links.length, n);
  await assert.rejects(s.invoke('ping'), /Not connected to Observatory on pc/);
});
