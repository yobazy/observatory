#!/usr/bin/env node
// Films the browser preview's made-up story a frame at a time.
//
//   node scripts/demo/film.mjs try decisions       play it once, a still every half second
//   node scripts/demo/film.mjs shoot decisions     take its frames
//   node scripts/demo/film.mjs cut decisions       lay them out and encode
//   node scripts/demo/film.mjs cut decisions 5.2   one frame, as a still
//   node scripts/demo/film.mjs all                 all of that for every scene, then docs/film
//   node scripts/demo/film.mjs join                every scene, with the music: film-4k.mp4
//                                                  and film.mp4 (1080p)
//
// DRAFT=1 films at half the size, for a third of the wait.
// HANDS=2 uses two browsers, not four.
// Frames and the finished files go in $FILM_DIR, or scripts/demo/take.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { root, startPreview } from "../lib/preview.mjs";
import { camera, FPS } from "./frames.mjs";
import { score } from "./music.mjs";
import pictures from "./pictures.mjs";
import * as scenes from "./scenes.mjs";

const [, , verb, name, still] = process.argv;
const scene = ["join", "all"].includes(verb) ? {} : scenes[name];
if (!scene || !["try", "shoot", "cut", "join", "all"].includes(verb)) throw new Error(`film.mjs all|join, or try|shoot|cut ${[...scenes.FILM, ...scenes.CLIPS].join("|")}`);
const takes = process.env.FILM_DIR ?? join(root, "scripts/demo/take");
const base = join(takes, name ?? "");
/** What a phone's browser is given, for a scene on one. */
const HAND = { width: 390, height: 700 };
/** Four pixels to one, so a close-up is still at full size in 4K. */
export const VIEW = { width: 1280, height: 720 };
const DRAFT = !!process.env.DRAFT;
const DENSITY = DRAFT ? 2 : 4;
const SHARP = DRAFT ? 1 : 2;
/** When the film is set: late morning, for the theme that follows the clock. */
const TIME = new Date("2026-12-22T15:40:00Z");

/** Browsers at once. Fewer on a busy machine: each wants about 1 GB. */
const HANDS = scene?.solo ? 1 : Number(process.env.HANDS ?? 4);
const spare = (h) => join(base, `join-${h}`);

/** Plays the scene once through, keeping the frames from `from` up to `to`. */
async function play(preview, { from, to, dir, density = DENSITY, every }) {
  const page = await preview.open({
    viewport: scene.phone ? HAND : VIEW, ...(scene.phone ? { isMobile: true, hasTouch: true } : {}), pictures, deviceScaleFactor: density, timezoneId: "America/New_York", film: TIME, settle: 1500, storage: scene.storage,
  });
  await page.clock.pauseAt(TIME.getTime() + 10_000);
  const cam = await camera(page, { dir, from, to, density, every });
  const stop = (id = null) => page.evaluate((detail) => void dispatchEvent(new CustomEvent("story:ask", { detail })), id);
  /** Time the film doesn't show. */
  const pass = async (s) => {
    for (let i = Math.round(s * FPS); i > 0; i--) await cam.pass();
  };
  if (scene.home) await page.keyboard.press("Shift+Meta+h");
  await pass(6);
  await scene.before?.({ page, stop, pass });
  const log = { length: 0, cursor: [], clicks: [], keys: [], looks: [], captions: [], cuts: [], spots: [] };
  let filming = true;
  let at = scene.from ?? { x: 640, y: 420 };
  await page.mouse.move(at.x, at.y);
  const frame = async () => {
    if (!filming) return cam.pass();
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
  async function click(target, { inset = 0.5, takes, spot = false } = {}) {
    const box = await target.boundingBox();
    if (!box) throw new Error("nothing there to click");
    await glide({ x: box.x + box.width * inset, y: box.y + box.height / 2 }, takes);
    // The one thing to look at: the rest dims for a moment.
    if (filming && spot) log.spots.push({ t: cam.now(), x: box.x, y: box.y, w: box.width, h: box.height });
    await hold(spot ? 0.25 : 0.1);
    if (filming) log.clicks.push(cam.now());
    await page.mouse.down();
    await hold(0.07);
    await page.mouse.up();
  }
  /** Typing, a key every few frames. */
  const type = async (text, each = 2) => {
    for (const c of text) {
      if (filming) log.keys.push(cam.now());
      await page.keyboard.type(c);
      for (let i = 0; i < each; i++) await frame();
    }
  };
  /** How a scene must end: the app changes, and a take that stops at a new
   *  question looks like any other. */
  const shows = async (text) => {
    if (!(await page.getByText(text).filter({ visible: true }).count())) throw new Error(`"${text}" isn't on screen`);
  };
  /** A cut: what `f` does happens, but the film picks up after it. */
  const offstage = async (f) => {
    filming = false;
    await f();
    filming = true;
    log.cuts.push(cam.count());
  };
  const played = scene.play({
    page, type, hold, glide, click, shows, offstage, stop,
    say: (text) => log.captions.push({ t: cam.now(), text }),
    look: (zoom, x = 640, y = 360, takes = 0.5) => log.looks.push({ t: cam.now(), zoom, x, y, takes }),
  });
  // A rehearsal that trips still leaves its stills.
  await (every ? played.catch((e) => console.log(`  stopped at ${cam.now().toFixed(1)}s: ${e.message.split("\n")[0]}`)) : played);
  log.length = cam.count();
  log.seen = cam.seen;
  return log;
}

/** Played once, for a sheet of small stills to look over. */
async function rehearse() {
  const dir = join(base, "try");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const preview = await startPreview({ phone: scene.phone });
  try {
    const log = await play(preview, { from: 0, to: Infinity, dir, density: 1, every: FPS / 2 });
    const wide = scene.phone ? "scale=300:-1,tile=6x3" : "scale=640:-1,tile=4x8";
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-pattern_type", "glob", "-i", join(dir, "*.png"), "-vf", wide, "-frames:v", "1", join(base, "sheet.png")]);
    console.log(`  ${(log.length / FPS).toFixed(1)}s, ${join(base, "sheet.png")}`);
  } finally {
    await preview.close();
  }
}

const keep = (log) => writeFileSync(join(base, "log.json"), JSON.stringify({ ...log, view: scene.phone ? HAND : VIEW, fps: FPS }));

/** Once through for its length, then a few browsers at a time, each keeping
 *  its own stretch and one frame of the next, to check they line up. */
async function shoot() {
  rmSync(base, { recursive: true, force: true });
  const dir = join(base, "shots");
  mkdirSync(dir, { recursive: true });
  const previews = [await startPreview({ phone: scene.phone })];
  try {
    // One browser's take is the take: nothing to line it up with.
    const log = await play(previews[0], { from: 0, to: HANDS === 1 ? Infinity : 0, dir });
    console.log(`  ${(log.length / FPS).toFixed(1)}s, ${log.length} frames`);
    if (HANDS === 1) return void keep(log);
    process.env.REUSE_BUILD = "1";
    while (previews.length < HANDS) previews.push(await startPreview({ phone: scene.phone }));
    const each = Math.ceil(log.length / HANDS);
    await Promise.all(previews.map(async (preview, h) => {
      const own = join(base, `hand-${h}`);
      mkdirSync(own);
      const mine = await play(preview, { from: h * each, to: Math.min(log.length, (h + 1) * each + 1), dir: own });
      // Not while it settles, before the first frame.
      const odd = mine.seen.findIndex((n, i) => i >= 6 * FPS && n !== log.seen[i]) - 6 * FPS;
      if (odd >= 0) console.log(`  take ${h} had something else on the page at ${(odd / FPS).toFixed(2)}s`);
      delete mine.seen;
      const { seen, ...rest } = log;
      const other = Object.keys(rest).filter((k) => JSON.stringify(mine[k]) !== JSON.stringify(rest[k]));
      if (other.length) throw new Error(`take ${h} went differently: ${other.join(", ")}`);
    }));
    for (let h = 0; h < HANDS; h++) {
      const own = join(base, `hand-${h}`);
      for (const f of readdirSync(own)) renameSync(join(own, f), Number.parseInt(f) < (h + 1) * each ? join(dir, f) : `${spare(h)}.png`);
      rmSync(own, { recursive: true });
    }
    for (let h = 0; h < HANDS - 1; h++) {
      const next = join(dir, `${String((h + 1) * each).padStart(5, "0")}.png`);
      const { stderr } = spawnSync("ffmpeg", ["-hide_banner", "-i", `${spare(h)}.png`, "-i", next, "-lavfi", "ssim", "-f", "null", "-"], { encoding: "utf8" });
      const alike = Number(stderr.match(/All:([\d.]+)/)?.[1]);
      console.log(`  join ${h + 1}: ${alike} alike`);
      // Under that, something jumps there.
      if (!(alike > 0.985)) throw new Error("two takes don't meet: shoot it again");
    }
    keep(log);
  } finally {
    await Promise.all(previews.map((p) => p.close()));
  }
}

async function cut() {
  if (scene.card) {
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, "log.json"), JSON.stringify({ card: true, length: scene.card * FPS, clicks: [], fps: FPS }));
  }
  copyFileSync(join(root, "src-tauri/icons/icon.png"), join(base, "icon.png"));
  const log = readFileSync(join(base, "log.json"), "utf8");
  const { length } = JSON.parse(log);
  copyFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), join(base, "geist.woff2"));
  writeFileSync(join(base, "log.js"), `window.LOG = ${log};\nwindow.LOG.first = ${name === scenes.FILM[0]};\n`);
  copyFileSync(join(root, "scripts/demo/film.html"), join(base, "film.html"));
  const out = join(base, "out");
  mkdirSync(out, { recursive: true });
  const gpu = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=vulkan", "--enable-features=Vulkan", "--allow-file-access-from-files"];
  async function lay(frames, file) {
    const browser = await chromium.launch({ channel: "chromium", args: process.platform === "linux" ? gpu : [] });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: SHARP });
    await page.goto(`file://${join(base, "film.html")}`);
    await page.evaluate(() => window.ready);
    const cdp = await page.context().newCDPSession(page);
    for (const f of frames) {
      await page.evaluate((n) => window.show(n), f);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: SHARP } });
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
  ff("-vf", to709, "-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "16", ...colour, "-movflags", "+faststart", join(base, `${name}-4k.mp4`));
  console.log(`  ${join(base, `${name}-4k.mp4`)}`);
}

/** Every scene, over the music. The window stays put from one to the next, so
 *  what's in it changes fast; the phone and the card take longer. */
function join_() {
  const melt = (f) => (scenes[f].card ? 0.4 : scenes[f].phone ? 0.35 : 0.13);
  const logs = scenes.FILM.map((f) => JSON.parse(readFileSync(join(takes, f, "log.json"), "utf8")));
  const starts = [];
  let t = 0;
  logs.forEach((log, i) => {
    if (i) t -= melt(scenes.FILM[i]);
    starts.push(t);
    t += log.length / FPS;
  });
  const seconds = t;
  const all = (key) => logs.flatMap((log, i) => (log[key] ?? []).map((at) => at + starts[i]));
  const sound = join(takes, "music.wav");
  writeFileSync(sound, score({ seconds, clicks: all("clicks"), keys: all("keys") }));
  const files = scenes.FILM.map((f) => join(takes, f, `${f}-4k.mp4`));
  const chain = files.slice(1).map((_, i) => `[${i ? `v${i}` : "0"}][${i + 1}]xfade=transition=${scenes[scenes.FILM[i + 1]].card ? "fadeblack" : "fade"}:duration=${melt(scenes.FILM[i + 1])}:offset=${starts[i + 1].toFixed(4)}[v${i + 1}]`);
  const colour = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
  const whole = join(takes, "film-4k.mp4");
  ff(...files.flatMap((f) => ["-i", f]), "-i", sound, "-filter_complex", chain.join(";"), "-map", `[v${files.length - 1}]`, "-map", `${files.length}:a`,
    "-af", "loudnorm=I=-18:TP=-2:LRA=9", "-ar", "48000", "-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "17", ...colour, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", whole);
  // Under 10 MB, the most GitHub takes for an attached video on a free plan.
  ff("-i", whole, "-vf", "scale=1920:1080:flags=lanczos", "-c:v", "libx264", "-threads", "4", "-preset", "veryslow", "-crf", "26", ...colour, "-c:a", "copy", "-movflags", "+faststart", join(takes, "film.mp4"));
  console.log(`  ${seconds.toFixed(1)}s, ${whole}`);
}

/** Every scene (or the ones named), one at a time, then the film and the
 *  README's clips. A scene's frames go once it's cut: they're 5 GB. */
function all() {
  for (const f of name ? process.argv.slice(3) : [...scenes.FILM, ...scenes.CLIPS]) {
    const run = (step) => spawnSync(process.execPath, [import.meta.filename, step, f], { stdio: "inherit" }).status === 0;
    // A busy machine can make a take miss its button: three goes at each.
    for (const step of scenes[f].card ? ["cut"] : ["shoot", "cut"]) {
      if (!run(step) && !run(step) && !run(step)) throw new Error(`${f}: ${step} failed three times`);
    }
    for (const dir of ["shots", "out"]) rmSync(join(takes, f, dir), { recursive: true, force: true });
  }
  join_();
  const out = DRAFT ? join(takes, "clips") : join(root, "docs/film");
  mkdirSync(out, { recursive: true });
  copyFileSync(join(takes, "film.mp4"), join(out, "film.mp4"));
  // Looping pictures, as GitHub plays no video from a repository's own files.
  for (const f of [...scenes.FILM, ...scenes.CLIPS].filter((f) => !scenes[f].card)) {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(takes, f, `${f}-4k.mp4`), "-vf", `fps=20,scale=1280:-1:flags=lanczos`, "-c:v", "libwebp_anim", "-q:v", "72", "-compression_level", "4", "-loop", "0", join(out, `${f}.webp`)], { stdio: "inherit" });
  }
}

await { try: rehearse, shoot, cut, join: join_, all }[verb]();
