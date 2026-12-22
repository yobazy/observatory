#!/usr/bin/env node
// Films the browser preview's made-up story a frame at a time.
//
//   node scripts/demo/film.mjs shoot decisions     take its frames
//   node scripts/demo/film.mjs cut decisions       lay them out and encode
//   node scripts/demo/film.mjs cut decisions 5.2   one frame, as a still
//
// Frames and the finished files go in $FILM_DIR, or scripts/demo/take.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { root, startPreview } from "../lib/preview.mjs";
import { camera, FPS } from "./frames.mjs";
import * as scenes from "./scenes.mjs";

const [, , verb, name, still] = process.argv;
const scene = scenes[name];
if (!scene || !["shoot", "cut"].includes(verb)) throw new Error(`film.mjs shoot|cut ${Object.keys(scenes).join("|")}`);
const base = join(process.env.FILM_DIR ?? join(root, "scripts/demo/take"), name);
/** Four pixels to one, so a close-up is still at full size in 4K. */
export const VIEW = { width: 1280, height: 720 };
const DENSITY = Number(process.env.DENSITY ?? 4);
/** When the film is set: late morning, for the theme that follows the clock. */
const TIME = new Date("2026-12-22T15:40:00Z");

const HANDS = 4;
const spare = (h) => join(base, `join-${h}`);

/** Plays the scene once through, keeping the frames from `from` up to `to`. */
async function play(preview, { from, to, dir }) {
  const page = await preview.open({
    viewport: VIEW, deviceScaleFactor: DENSITY, timezoneId: "America/New_York", film: TIME, settle: 1500, storage: scene.storage,
  });
  await page.clock.pauseAt(TIME.getTime() + 10_000);
  const cam = await camera(page, { dir, from, to, density: DENSITY });
  for (let i = 0; i < 6 * FPS; i++) await cam.pass();
  const log = { length: 0, cursor: [], clicks: [], looks: [], captions: [] };
  let at = scene.from ?? { x: 640, y: 420 };
  await page.mouse.move(at.x, at.y);
  const frame = async () => {
    await cam.frame();
    log.cursor.push([+at.x.toFixed(2), +at.y.toFixed(2)]);
  };
  const hold = async (s) => {
    for (let i = Math.round(s * FPS); i > 0; i--) await frame();
  };
  /** Along a slight arc, quick to leave and slow to arrive, as a hand does. */
  async function glide(to, takes) {
    const from = at;
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const far = Math.hypot(dx, dy) || 1;
    const n = Math.round((takes ?? 0.28 + far / 2200) * FPS);
    const bow = Math.min(26, far * 0.06) / far;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const p = 0.45 * t * t * (3 - 2 * t) + 0.55 * (1 - (1 - t) ** 3);
      const side = Math.sin(Math.PI * p) * bow;
      at = { x: from.x + dx * p + dy * side, y: from.y + dy * p - dx * side };
      await page.mouse.move(at.x, at.y);
      await frame();
    }
  }
  async function click(target, { inset = 0.5, takes } = {}) {
    const box = await target.boundingBox();
    if (!box) throw new Error("nothing there to click");
    await glide({ x: box.x + box.width * inset, y: box.y + box.height / 2 }, takes);
    await hold(0.1);
    log.clicks.push(cam.now());
    await page.mouse.down();
    await hold(0.07);
    await page.mouse.up();
  }
  await scene.play({
    page, hold, glide, click,
    say: (text) => log.captions.push({ t: cam.now(), text }),
    look: (zoom, x = 640, y = 360, takes = 1.1) => log.looks.push({ t: cam.now(), zoom, x, y, takes }),
    stop: (id = null) => page.evaluate((detail) => void dispatchEvent(new CustomEvent("story:ask", { detail })), id),
  });
  log.length = cam.count();
  return log;
}

/** Once through for its length, then a few browsers at a time, each keeping
 *  its own stretch and one frame of the next, to check they line up. */
async function shoot() {
  rmSync(base, { recursive: true, force: true });
  const dir = join(base, "shots");
  mkdirSync(dir, { recursive: true });
  const previews = [await startPreview()];
  try {
    const log = await play(previews[0], { from: 0, to: 0, dir });
    console.log(`  ${(log.length / FPS).toFixed(1)}s, ${log.length} frames`);
    process.env.REUSE_BUILD = "1";
    while (previews.length < HANDS) previews.push(await startPreview());
    const each = Math.ceil(log.length / HANDS);
    await Promise.all(previews.map(async (preview, h) => {
      const own = join(base, `hand-${h}`);
      mkdirSync(own);
      const mine = await play(preview, { from: h * each, to: Math.min(log.length, (h + 1) * each + 1), dir: own });
      if (JSON.stringify(mine) !== JSON.stringify(log)) throw new Error(`take ${h} went differently`);
    }));
    for (let h = 0; h < HANDS; h++) {
      const own = join(base, `hand-${h}`);
      for (const f of readdirSync(own)) renameSync(join(own, f), Number.parseInt(f) < (h + 1) * each ? join(dir, f) : `${spare(h)}.png`);
      rmSync(own, { recursive: true });
    }
    for (let h = 0; h < HANDS - 1; h++) {
      const next = join(dir, `${String((h + 1) * each).padStart(5, "0")}.png`);
      const { stderr } = spawnSync("ffmpeg", ["-hide_banner", "-i", `${spare(h)}.png`, "-i", next, "-lavfi", "ssim", "-f", "null", "-"], { encoding: "utf8" });
      console.log(`  join ${h + 1}: ${stderr.match(/All:([\d.]+)/)?.[1]} alike`);
    }
    writeFileSync(join(base, "log.json"), JSON.stringify({ ...log, view: VIEW, fps: FPS }));
  } finally {
    await Promise.all(previews.map((p) => p.close()));
  }
}

async function cut() {
  const log = readFileSync(join(base, "log.json"), "utf8");
  const { length } = JSON.parse(log);
  copyFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), join(base, "geist.woff2"));
  writeFileSync(join(base, "log.js"), `window.LOG = ${log};\n`);
  copyFileSync(join(root, "scripts/demo/film.html"), join(base, "film.html"));
  const out = join(base, "out");
  mkdirSync(out, { recursive: true });
  const gpu = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=vulkan", "--enable-features=Vulkan", "--allow-file-access-from-files"];
  async function lay(frames, file) {
    const browser = await chromium.launch({ channel: "chromium", args: process.platform === "linux" ? gpu : [] });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
    await page.goto(`file://${join(base, "film.html")}`);
    await page.evaluate(() => window.ready);
    const cdp = await page.context().newCDPSession(page);
    for (const f of frames) {
      await page.evaluate((n) => window.show(n), f);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 2 } });
      writeFileSync(file(f), Buffer.from(data, "base64"));
    }
    await browser.close();
  }
  if (still) return lay([Math.round(Number(still) * FPS)], () => join(base, `still-${still}.png`));
  // A few browsers at once, each with its own stretch.
  const each = Math.ceil(length / HANDS);
  await Promise.all(Array.from({ length: HANDS }, (_, h) =>
    lay(Array.from({ length: Math.max(0, Math.min(each, length - h * each)) }, (_, i) => h * each + i), (f) => join(out, `${String(f).padStart(5, "0")}.png`))));
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(out, "%05d.png"), ...a], { stdio: "inherit" });
  const colour = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  const to709 = "scale=out_color_matrix=bt709:out_range=tv";
  ff("-vf", to709, "-c:v", "libx264", "-preset", "medium", "-crf", "16", ...colour, "-movflags", "+faststart", join(base, `${name}-4k.mp4`));
  console.log(`  ${join(base, `${name}-4k.mp4`)}`);
}

await (verb === "shoot" ? shoot() : cut());
