// A piece of the app in a real browser: `code` is a page that imports it and
// puts it on screen, bundled with the app's own styles.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { rolldown } from 'rolldown';

export const src = fileURLToPath(new URL('../../src/', import.meta.url));

/** The page's code, and its styles. They load in no fixed order, so the blocks'
 *  own go last, where one that's too broad wins and shows. `swap` changes a
 *  file's text by its name's end. */
async function bundle(PAGE, swap) {
  const css = [];
  const b = await rolldown({
    input: 'page',
    platform: 'browser',
    logLevel: 'silent',
    // Vite's own imports (a worker, a file's address) have nothing to do here.
    plugins: [
      {
        name: 'page',
        resolveId: (id) => (id === 'page' ? `${src}page.tsx` : /\?(worker|url|raw)/.test(id) ? `\0none:${id}` : null),
        load(id) {
          if (id.endsWith('.css')) css[id.endsWith('/blocks.css') ? 'push' : 'unshift'](readFileSync(id, 'utf8'));
          const swapped = Object.keys(swap).find((end) => id.endsWith(end));
          if (swapped) return swap[swapped](readFileSync(id, 'utf8'));
          return id === `${src}page.tsx` ? PAGE : id.startsWith('\0none:') ? 'export default class {}' : null;
        },
      },
    ],
    moduleTypes: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.woff2': 'empty' },
    transform: { define: { 'import.meta.env.DEV': 'false', 'import.meta.env.VITE_OBSERVATORY_CHANNEL': 'undefined', 'import.meta.env.MODE': '"test"', 'process.env.NODE_ENV': '"production"' } },
  });
  const { output } = await b.generate({ format: 'esm', codeSplitting: false });
  return { code: output[0].code, css: css.join('\n') };
}

/** Playwright's own Chromium, or the Chrome already there, as on GitHub's machines. */
const launch = () => chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));

const built = new Map();
/** `code` open in a page of its own; `ready` waits for something in it, or
 *  fails with what went wrong. */
export async function openPage(t, code, { swap = {}, before } = {}) {
  if (!built.has(code)) built.set(code, bundle(code, swap));
  const { code: js, css } = await built.get(code);
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const wrong = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  if (before) await page.addInitScript(...before);
  await page.route('http://localhost/**', (r) =>
    r.request().url().endsWith('/page.js')
      ? r.fulfill({ contentType: 'text/javascript', body: js })
      : r.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${css}</style><div id="root"></div><script type="module" src="/page.js"></script>` }),
  );
  await page.goto('http://localhost/');
  return { page, ready: (at) => at.waitFor({ timeout: 20_000 }).catch((e) => assert.fail(`${e.message}\n${wrong.join('\n')}`)) };
}
