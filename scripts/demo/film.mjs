#!/usr/bin/env node
// Films the browser preview's made-up story a frame at a time.
//
//   node scripts/demo/film.mjs try decisions       play it once, three stills a second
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
/** Where a shot sits: the frame under its caption, and how much of it. */
const STAGE = { w: 1728, h: 872 };
/** The window, unless the scene has its own. */
export const VIEW = { width: 1280, height: 720 };
const DRAFT = !!process.env.DRAFT;
const DENSITY = DRAFT ? 3 : 5;
const SHARP = DRAFT ? 1 : 2;
/** When the film is set: late morning, for the theme that follows the clock. */
const TIME = new Date("2026-12-22T15:40:00Z");

/** Browsers at once. Fewer on a busy machine: each wants about 1 GB. */
const HANDS = scene?.solo ? 1 : Number(process.env.HANDS ?? 4);
const spare = (h) => join(base, `join-${h}`);

/** Plays the scene once through, keeping the frames from `from` up to `to`. */
async function play(preview, { from, to, dir, density = DENSITY + (scene.finer ?? 0), every }) {
  const page = await preview.open({
    viewport: scene.phone ? HAND : (scene.view ?? VIEW), ...(scene.phone ? { isMobile: true, hasTouch: true } : {}), pictures, deviceScaleFactor: density, timezoneId: "America/New_York", film: TIME, settle: 1500, storage: scene.storage,
  });
  // A busy machine can take a while to get this far.
  await page.clock.pauseAt(TIME.getTime() + 90_000);
  const cam = await camera(page, { dir, from, to, density, every });
  const stop = (id = null) => page.evaluate((detail) => void dispatchEvent(new CustomEvent("story:ask", { detail })), id);
  /** Time the film doesn't show. */
  const pass = async (s) => {
    for (let i = Math.round(s * FPS); i > 0; i--) await cam.pass();
  };
  if (scene.home) await page.keyboard.press("Shift+Meta+h");
  await pass(6);
  // No red lines under what's typed.
  await page.evaluate(() => void (document.documentElement.spellcheck = false));
  await scene.before?.({ page, stop, pass });
  const log = { length: 0, cursor: [], clicks: [], keys: [], looks: [], captions: [], cuts: [], marks: [], hands: [], dips: [] };
  let filming = true;
  /** The pointer is out of sight until it has something to do. */
  let hand = false;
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
  async function click(target, { inset = 0.5, down = 0.5, takes = 0.35, cut = false, from = { x: 90, y: 4 } } = {}) {
    const box = await target.boundingBox();
    if (!box) throw new Error("nothing there to click");
    const to = { x: box.x + box.width * inset, y: box.y + box.height * down };
    if (filming && !hand) {
      // In from the side, so it lights up nothing on its way.
      at = { x: to.x + from.x, y: to.y + from.y };
      hand = true;
      log.hands.push({ t: cam.now(), on: true });
    }
    await glide(to, takes);
    await hold(0.12);
    if (filming) log.clicks.push(cam.now());
    await page.mouse.down();
    // Long enough to see it go down.
    await hold(cut ? 0.16 : 0.07);
    // The film cuts on the click: what it does is the next shot.
    if (cut) filming = false;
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
    hand = false;
    log.cuts.push(cam.count());
    log.hands.push({ t: cam.now(), on: false });
  };
  /** The part of the page these things take up, with room around it. */
  const around = async (things, { pad = 14, left = pad, right = pad, top = pad, bottom = pad } = {}) => {
    const boxes = await Promise.all([things].flat().map(async (l) => ("width" in l ? l : l.boundingBox())));
    if (boxes.some((b) => !b)) throw new Error("nothing there to look at");
    const x = Math.min(...boxes.map((b) => b.x)) - left, y = Math.min(...boxes.map((b) => b.y)) - top;
    return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) + right - x, height: Math.max(...boxes.map((b) => b.y + b.height)) + bottom - y };
  };
  const { width: PW, height: PH } = scene.view ?? VIEW;
  const whole = { x: 0, y: 0, width: PW, height: PH };
  /** Shows a part of the page and nothing else: cut to, or moved to in
   *  `takes` seconds. It widens to the shape of the stage, unless it's to keep
   *  its `own`; `beside` puts the caption to its left. */
  const look = (part, { takes = 0, beside = false, own = beside } = {}) => {
    let { x, y, width: w, height: h } = part;
    if (!own && !scene.phone) {
      const shape = STAGE.w / STAGE.h;
      if (w / h < shape) [x, w] = [x - (h * shape - w) / 2, h * shape];
      else [y, h] = [y - (w / shape - h) / 2, w / shape];
    }
    w = Math.min(w, PW), h = Math.min(h, PH);
    x = Math.max(0, Math.min(PW - w, x)), y = Math.max(0, Math.min(PH - h, y));
    const r = (n) => +n.toFixed(2);
    log.looks.push({ t: cam.now(), x: r(x), y: r(y), w: r(w), h: r(h), takes, beside });
  };
  /** Lights these up, one after another; `dim` darkens the rest. */
  const mark = async (things, { lasts = 1, gap = 0.12, after = 0, tone = "ask", dim = false } = {}) => {
    for (const [i, l] of things.entries()) {
      const b = "width" in l ? l : await l.boundingBox();
      log.marks.push({ t: cam.now() + after + i * gap, until: cam.now() + lasts, tone, dim, x: b.x, y: b.y, w: b.width, h: b.height });
    }
  };
  /** Time passes here. */
  const dip = () => log.dips.push(cam.now());
  /** Where these words are on the page, for a mark or a look. */
  const words = async (text, pad = 5) => {
    const box = await page.evaluate((want) => {
      let found;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const at = walk.currentNode.data.indexOf(want);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(walk.currentNode, at);
        range.setEnd(walk.currentNode, at + want.length);
        const b = range.getBoundingClientRect();
        if (b.width) found = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
      return found;
    }, text);
    if (!box) throw new Error(`"${text}" isn't on the page`);
    return { x: box.x - pad, y: box.y - pad / 2, width: box.width + 2 * pad, height: box.height + pad };
  };
  const played = scene.play({
    page, type, hold, glide, click, shows, offstage, stop, around, look, mark, dip, words, whole,
    say: (text) => log.captions.push({ t: cam.now(), text }),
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
    const log = await play(preview, { from: 0, to: Infinity, dir, density: 2, every: FPS / 3 });
    keep(log);
    const sheet = join(base, "sheet");
    rmSync(sheet, { recursive: true, force: true });
    mkdirSync(sheet);
    const shot = readdirSync(dir).map((f) => Number.parseInt(f)).filter((f) => f < log.cursor.length).sort((x, y) => x - y);
    await stage(shot, (f) => join(sheet, `${String(f).padStart(5, "0")}.png`), { sharp: 0.5, shots: "try" });
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-pattern_type", "glob", "-i", join(sheet, "*.png"), "-vf", "tile=4x8", "-frames:v", "1", join(base, "sheet.png")]);
    console.log(`  ${(log.length / FPS).toFixed(1)}s, ${join(base, "sheet.png")}`);
  } finally {
    await preview.close();
  }
}

const keep = (log) => writeFileSync(join(base, "log.json"), JSON.stringify({ ...log, view: scene.phone ? HAND : (scene.view ?? VIEW), stage: STAGE, fps: FPS }));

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

/** Lays a scene's frames out on the stage, each to its file. */
async function stage(frames, file, { sharp = SHARP, shots = "shots" } = {}) {
  copyFileSync(join(root, "src-tauri/icons/icon.png"), join(base, "icon.png"));
  copyFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), join(base, "geist.woff2"));
  copyFileSync(join(root, "scripts/demo/film.html"), join(base, "film.html"));
  const log = { ...JSON.parse(readFileSync(join(base, "log.json"), "utf8")), first: name === scenes.FILM[0], shots };
  writeFileSync(join(base, "log.js"), `window.LOG = ${JSON.stringify(log)};\n`);
  const gpu = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=vulkan", "--enable-features=Vulkan", "--allow-file-access-from-files"];
  const lay = async (own) => {
    const browser = await chromium.launch({ channel: "chromium", args: process.platform === "linux" ? gpu : [] });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: sharp });
    await page.goto(`file://${join(base, "film.html")}`);
    await page.evaluate(() => window.ready);
    const cdp = await page.context().newCDPSession(page);
    for (const f of own) {
      await page.evaluate((n) => window.show(n), f);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: sharp } });
      writeFileSync(file(f), Buffer.from(data, "base64"));
    }
    await browser.close();
  };
  // A few browsers at once, each with its own stretch.
  const each = Math.ceil(frames.length / HANDS);
  await Promise.all(Array.from({ length: Math.ceil(frames.length / each) }, (_, h) => lay(frames.slice(h * each, (h + 1) * each))));
}

async function cut() {
  if (scene.card) {
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, "log.json"), JSON.stringify({ card: true, length: scene.card * FPS, clicks: [], fps: FPS }));
  }
  const { length } = JSON.parse(readFileSync(join(base, "log.json"), "utf8"));
  const out = join(base, "out");
  // A longer cut's last frames would end up on the end of this one.
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  if (still) return stage([Math.round(Number(still) * FPS)], () => join(base, `still-${still}.png`));
  await stage(Array.from({ length }, (_, f) => f), (f) => join(out, `${String(f).padStart(5, "0")}.png`));
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(out, "%05d.png"), ...a], { stdio: "inherit" });
  const colour = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  const to709 = "scale=out_color_matrix=bt709:out_range=tv";
  ff("-vf", to709, "-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "16", ...colour, "-movflags", "+faststart", join(base, `${name}-4k.mp4`));
  console.log(`  ${join(base, `${name}-4k.mp4`)}`);
}

/** Every scene, cut one to the next, over the music. */
function join_() {
  const logs = scenes.FILM.map((f) => JSON.parse(readFileSync(join(takes, f, "log.json"), "utf8")));
  const starts = [];
  let t = 0;
  logs.forEach((log) => {
    starts.push(t);
    t += log.length / FPS;
  });
  const seconds = t;
  const all = (key) => logs.flatMap((log, i) => (log[key] ?? []).map((at) => at + starts[i]));
  const sound = join(takes, "music.wav");
  writeFileSync(sound, score({ seconds, clicks: all("clicks"), keys: all("keys") }));
  const files = scenes.FILM.map((f) => join(takes, f, `${f}-4k.mp4`));
  const chain = `${files.map((_, i) => `[${i}:v]`).join("")}concat=n=${files.length}:v=1:a=0[film]`;
  const colour = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
  const whole = join(takes, "film-4k.mp4");
  ff(...files.flatMap((f) => ["-i", f]), "-i", sound, "-filter_complex", chain, "-map", "[film]", "-map", `${files.length}:a`,
    "-af", "loudnorm=I=-18:TP=-2:LRA=9", "-ar", "48000", "-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "17", ...colour, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", whole);
  const lasts = (stream) => Number(execFileSync("ffprobe", ["-v", "error", "-select_streams", stream, "-show_entries", "stream=duration", "-of", "csv=p=0", whole], { encoding: "utf8" }));
  if (Math.abs(lasts("v") - lasts("a")) > 0.2 || Math.abs(lasts("v") - seconds) > 0.2) throw new Error(`the picture lasts ${lasts("v")}s, the sound ${lasts("a")}s, of ${seconds.toFixed(1)}s`);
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
