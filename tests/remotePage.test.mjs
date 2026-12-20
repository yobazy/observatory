import test from 'node:test';
import assert from 'node:assert/strict';
import { remotePage } from '../src/nebula/remotePage.ts';

const folder = 'https://pc.example.ts.net:7443/preview/home/me/mockups/';

test("another machine's page finds what's beside it, with its doctype still first", () => {
  const page = remotePage('<!doctype html><html><head lang="en"><title>x</title></head><body>hi</body></html>', folder, ['LINKS']);
  assert.ok(page.startsWith(`<!doctype html><html><head lang="en"><base href="${folder}"><meta http-equiv="Content-Security-Policy"`));
  assert.ok(page.endsWith('<script>LINKS</script></body></html>'));
});

test('a page with no head or body still gets both', () => {
  const page = remotePage('<p>hi</p>', folder, ['LINKS']);
  assert.ok(page.startsWith(`<base href="${folder}">`));
  assert.ok(page.endsWith('<script>LINKS</script>'));
});

test('a folder name cannot break out of the base tag', () => {
  assert.ok(remotePage('', 'https://pc/"><script>x</script>/').startsWith('<base href="https://pc/&quot;>&lt;script>x&lt;/script>/">'));
});
