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

/** Waits until `read` gives `want` (a value, or a pattern for its text), as
 *  long as a slow machine takes. Past that it fails as the assertion does.
 *  Something true already passes at once: wait for what the step changes. */
export async function until(read, want) {
  const end = Date.now() + 20_000;
  for (;;) {
    const got = await read();
    try {
      return want instanceof RegExp ? assert.match(got, want) : assert.deepEqual(got, want);
    } catch (e) {
      if (Date.now() > end) throw e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Two frames on: what was just done is drawn, and its scroll has been heard. */
export const drawn = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

/** Once nothing on the page is still gliding or fading. */
export const still = async (page) => {
  await drawn(page);
  await until(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime)).length), 0);
};

/** `ms` on the page's own clock, for the app's own delays and for showing that
 *  something does not happen. A page held up gets its time all the same. */
export const pause = (page, ms) => page.evaluate((ms) => new Promise((r) => setTimeout(r, ms)), ms);

/** `SLOW=100 npm test` runs each page as a busy machine does: in bursts, its CPU
 *  that many times slower, and nothing drawn. Slowed all the time instead, it
 *  finds nothing: the test's keys and reads wait for the page just as long.
 *  Returns what ends it. */
async function slow(page, rate) {
  const cdp = await page.context().newCDPSession(page);
  const all = await page.context().browser().newBrowserCDPSession();
  const gpu = (await all.send('SystemInfo.getProcessInfo')).processInfo.find((p) => p.type === 'GPU')?.id;
  const cpu = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const draws = (on) => gpu && process.kill(gpu, on ? 'SIGCONT' : 'SIGSTOP');
  let done = false;
  const bursts = async (start, end) => {
    const wait = () => new Promise((r) => setTimeout(r, 100 + Math.random() * 500));
    for (await wait(); !done; await wait()) {
      await start();
      await wait();
      await end();
    }
  };
  // Closing the page ends them.
  bursts(() => cpu(rate), () => cpu(1)).catch(() => {});
  bursts(() => draws(false), () => draws(true)).catch(() => {});
  return () => ((done = true), draws(true));
}

const built = new Map();
/** `code` open in a page of its own; `ready` waits for something in it, or
 *  fails with what went wrong. */
export async function openPage(t, code, { swap = {}, before } = {}) {
  if (!built.has(code)) built.set(code, bundle(code, swap));
  const { code: js, css } = await built.get(code);
  const browser = await launch();
  let quick = () => {};
  // A browser that can't draw can't close.
  t.after(() => (quick(), browser.close()));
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
  // Not sooner: Chromium can hang when its CPU is slowed as a page loads.
  if (process.env.SLOW) quick = await slow(page, Number(process.env.SLOW));
  return { page, ready: (at) => at.waitFor({ timeout: 20_000 }).catch((e) => assert.fail(`${e.message}\n${wrong.join('\n')}`)) };
}
