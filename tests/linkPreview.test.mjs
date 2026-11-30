import test from 'node:test';
import assert from 'node:assert/strict';
import { githubLine, previewFor, previewable } from '../src/nebula/linkPreview.ts';

test('public links get a card', () => {
  for (const url of ['https://github.com/example/storefront/pull/221', 'http://docs.example.com/a?b=c', 'https://8.8.8.8/', 'https://100.128.0.1/', 'https://[2606:4700::1111]/']) {
    assert.equal(previewable(url), true, url);
  }
});

test('private, local and tailnet links never do', () => {
  for (const url of [
    'http://localhost:5173/',
    'http://app.localhost/',
    'http://printer.local/',
    'https://devbox.tail1234.ts.net:8443/',
    'http://intranet/',
    'http://10.1.2.3/',
    'http://172.16.0.1/',
    'http://192.168.0.10/',
    'http://127.0.0.1:8080/',
    'http://169.254.169.254/latest/meta-data',
    'http://100.101.102.103/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[fd7a:115c:a1e0::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:10.0.0.1]/',
    'https://user:pass@example.com/',
    'file:///etc/hosts',
    'mailto:a@example.com',
    'not a url',
  ]) {
    assert.equal(previewable(url), false, url);
  }
});

test('a GitHub card says its number, state and author', () => {
  assert.equal(githubLine({ kind: 'github', title: 'x', site: 'a/b', number: 221, state: 'open', author: 'sam' }), '#221 · open · by sam');
  assert.equal(githubLine({ kind: 'github', title: 'x', site: 'GitHub' }), '');
});

test('a card is asked for once, and a private link never', async () => {
  let calls = 0;
  const fetch = async () => {
    calls++;
    return { kind: 'web', title: 'T', site: 'example.com' };
  };
  await previewFor('https://example.com/once', fetch);
  await previewFor('https://example.com/once', fetch);
  assert.equal(calls, 1);
  assert.equal(await previewFor('http://localhost/', fetch), null);
  assert.equal(calls, 1);
  assert.equal(await previewFor('https://example.com/fails', async () => { throw new Error('offline'); }), null, 'fails quietly');
});
