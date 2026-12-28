// The browser preview, built and opened in Chromium, for the scripts that
// take its picture (scripts/screenshots.mjs, scripts/demo/film.mjs). Its data
// is made up (src/nebula/mock.ts), so no real session is ever in shot.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright";

export const root = new URL("../..", import.meta.url).pathname;
export const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, stdio: "inherit", ...options });

/** A port nothing is using, so a run never shoots someone else's server. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** The zone where it's late morning now: the Night watch theme follows the
 *  clock, and pictures taken at night would come out another colour. */
function lateMorning() {
  const ahead = ((11 - new Date().getUTCHours() + 36) % 24) - 12;
  return ahead === 0 ? "Etc/GMT" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

/** Build the app and serve it (or the last build, with REUSE_BUILD). `open` gives a page on it, closing the one
 *  before, with `storage` in its localStorage before it loads, once it has
 *  settled. With `film`, the same time and the same luck every
 *  time, and a clock that can be stopped (scripts/demo/frames.mjs). With
 *  `phone`, the page a phone's browser gets, on the same made-up data. */
export async function startPreview({ phone = false } = {}) {
  const build = phone ? ["--mode", "web", "--outDir", "scripts/demo/take/phone-build"] : [];
  if (!process.env.REUSE_BUILD) run("npx", ["vite", "build", "--logLevel", "warn", ...build], { env: { ...process.env, ...(phone ? { VITE_PREVIEW: "1" } : {}) } });
  const port = await freePort();
  const url = `http://localhost:${port}/`;
  const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(port), "--strictPort", ...build], {
    cwd: root,
    stdio: "ignore",
  });
  process.on("exit", () => server.kill());
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    if (i === 50) throw new Error("the preview server didn't start");
    await new Promise((r) => setTimeout(r, 200));
  }
  // The plates are WebGL: on Linux, ask for the graphics card.
  const gpu = process.platform === "linux" ? ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=vulkan", "--enable-features=Vulkan"] : [];
  let browser = null;
  async function open({ storage = {}, settle = 6000, home = false, film = null, pictures = null, ...options } = {}) {
    // A browser each time: a second window in one browser stops drawing, and
    // a click waits on it forever.
    await browser?.close();
    browser = await chromium.launch({ channel: "chromium", args: gpu });
    const context = await browser.newContext({ colorScheme: "dark", deviceScaleFactor: 2, timezoneId: lateMorning(), ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on("pageerror", (e) => console.warn(`  page error: ${e.message}`));
    await page.addInitScript((kept) => {
      for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
    }, storage);
    if (pictures) await page.addInitScript((p) => void (window.demoPictures = p), pictures);
    if (phone) {
      // Its server is up and has nothing to say: the data is in the page.
      await page.addInitScript(() => {
        window.WebSocket = class extends EventTarget {
          static OPEN = 1;
          readyState = 0;
          constructor() {
            super();
            setTimeout(() => {
              this.readyState = 1;
              const up = new Event("open");
              this.onopen?.(up);
              this.dispatchEvent(up);
            });
          }
          send() {}
          close() {}
        };
      });
    }
    if (film) {
      await page.clock.install({ time: film });
      await page.addInitScript(() => {
        let n = 7;
        Math.random = () => ((n = (n * 48271) % 2147483647) - 1) / 2147483646;
      });
    }
    await page.goto(url);
    // The telescope splash, then the sand plates settling.
    await page.waitForTimeout(settle);
    // Home greets a launch: past it, to the threads.
    if (!home) await page.locator(".app-rail").getByRole("button", { name: /^Threads:/ }).click();
    return page;
  }
  const close = async () => {
    await browser?.close();
    server.kill();
  };
  return { open, close };
}

/** A button by its exact label. */
export const button = (page, label) => page.locator("button").filter({ hasText: new RegExp(`^\\s*${label}\\s*$`, "i") });
