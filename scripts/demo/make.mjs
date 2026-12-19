#!/usr/bin/env node
// Makes the README's demo from the browser preview's made-up story
// (src/nebula/mockStory.ts): a thread stops with a question, you answer, it
// opens a pull request, the checks pass and you merge.
//
//   node scripts/demo/make.mjs           record, then render
//   node scripts/demo/make.mjs render    render the last recording again
//
// It writes docs/demo.mp4, and docs/demo.webp cut from it for the README.
// The recording and its log stay in scripts/demo/take, out of git.
// HyperFrames (Apache-2.0, by HeyGen) turns index.html into the video. It's
// pinned in this folder's own package.json, apart from the app's, and
// installed on the first run with its install scripts off. Needs ffmpeg.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { button, root, run, startPreview } from "../lib/preview.mjs";

const here = join(root, "scripts/demo");
const take = join(here, "take");
const VIEW = { width: 1152, height: 720 };
/** Where the pointer rests: beside the conversation, over nothing that minds. */
const CLEAR = { x: 1120, y: 560 };
mkdirSync(take, { recursive: true });

async function record() {
  const preview = await startPreview();
  const frames = mkdtempSync(join(tmpdir(), "observatory-demo-"));
  try {
    const page = await preview.open({ viewport: VIEW, storage: { "mock.scene": "story", "observatory.paneMode": "read" } });
    const shots = [];
    const cdp = await page.context().newCDPSession(page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = join(frames, `${shots.length}.jpg`);
      writeFileSync(file, Buffer.from(data, "base64"));
      shots.push({ t: metadata.timestamp, file });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await page.mouse.move(700, 520);
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: VIEW.width * 2, maxHeight: VIEW.height * 2 });
    await page.waitForTimeout(300);

    const start = Date.now() / 1000;
    const now = () => Date.now() / 1000 - start;
    const pause = (ms) => page.waitForTimeout(ms);
    const cursor = [{ t: 0, x: 700, y: 520 }];
    const clicks = [];
    const camera = [];
    const captions = [];
    const say = (text) => captions.push({ t: now(), text });
    const look = (zoom, x = VIEW.width / 2, y = VIEW.height / 2) => camera.push({ t: now(), zoom, x, y });
    /** Glide there; the real pointer lands as the drawn one does. */
    async function glide(x, y, takes = 0.55) {
      cursor.push({ t: now(), x, y, takes });
      await pause(takes * 1000);
      await page.mouse.move(x, y);
    }
    /** Rest out of the way. The real pointer goes first, so what it was on
     *  doesn't open its hover card on the way. */
    async function rest() {
      await page.mouse.move(CLEAR.x, CLEAR.y);
      await glide(CLEAR.x, CLEAR.y, 0.8);
    }
    async function click(target) {
      const box = await target.boundingBox();
      const x = box.x + Math.min(box.width / 2, 90);
      const y = box.y + box.height / 2;
      await glide(x, y);
      await pause(250);
      clicks.push(now());
      await page.mouse.click(x, y);
    }

    // 1. Three agents at work, and one of them stops.
    say("Three agents are working.");
    await pause(1300);
    look(1.42, 0, 250);
    await pause(1100);
    await page.evaluate(() => dispatchEvent(new Event("story:ask")));
    await pause(250);
    say("One stops to ask you something.");
    await pause(1100);
    // 2. Open it and read what it's asking.
    await click(page.getByText("Cart Sync Retries", { exact: true }).first());
    await page.mouse.move(CLEAR.x, CLEAR.y);
    await pause(350);
    look(1.42, 800, 720);
    await rest();
    await pause(2600);
    // 3. Answer it.
    await click(page.locator("button").filter({ hasText: /Back off, then stop/ }).first());
    say("Pick an answer and it gets back to work.");
    await pause(300);
    await rest();
    await page.getByText("Failed cart syncs now retry").waitFor({ timeout: 20_000 });
    say("It opens a pull request.");
    await pause(1400);
    // 4. The branch's row has the pull request, its checks still running.
    look(1.42, 0, 250);
    await button(page, "Merge").first().waitFor({ timeout: 20_000 });
    say("Its checks pass, so you merge it.");
    await pause(1200);
    await click(button(page, "Merge").first());
    await pause(700);
    await click(button(page, "Merge").last());
    // It offers to delete the merged branch's worktree.
    await pause(800);
    await click(button(page, "Clean up").last());
    say("Merged and cleaned up. The other two are still working.");
    await pause(400);
    await click(page.getByText("Search Synonyms", { exact: true }).first());
    await page.mouse.move(700, 600);
    await glide(560, 420, 0.8);
    await pause(2600);
    const length = now();
    await cdp.send("Page.stopScreencast");

    // The screencast sends a frame only when something changed: hold each one
    // until the next, from the one on screen when the log started.
    const first = Math.max(0, shots.findLastIndex((s) => s.t <= start));
    const list = shots.slice(first).map((s, i, all) => {
      const from = Math.max(s.t, start);
      const to = i + 1 < all.length ? Math.max(all[i + 1].t, start) : start + length;
      return `file '${s.file}'\nduration ${Math.max(0, to - from).toFixed(4)}`;
    });
    const concat = join(frames, "frames.txt");
    writeFileSync(concat, `${list.join("\n")}\nfile '${shots.at(-1).file}'\n`);
    run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat, "-vf", "fps=30",
      "-c:v", "libx264", "-crf", "10", "-g", "15", "-pix_fmt", "yuv420p", join(take, "recording.mp4")]);
    writeFileSync(join(take, "take.json"), JSON.stringify({ view: VIEW, length, cursor, clicks, camera, captions }, null, 2));
    console.log(`  recorded ${length.toFixed(1)}s, ${shots.length} frames`);
  } finally {
    await preview.close();
    rmSync(frames, { recursive: true, force: true });
  }
}

function render() {
  if (!existsSync(join(take, "take.json"))) throw new Error("nothing recorded yet: run node scripts/demo/make.mjs");
  const log = readFileSync(join(take, "take.json"), "utf8");
  const length = (Math.floor(JSON.parse(log).length * 30) / 30).toFixed(3);
  writeFileSync(join(take, "take.js"), `window.TAKE = ${log};\n`);
  writeFileSync(join(take, "index.html"), readFileSync(join(here, "index.html"), "utf8").replaceAll("%LENGTH%", length));
  if (!existsSync(join(here, "node_modules/hyperframes"))) run("npm", ["ci", "--ignore-scripts"], { cwd: here });
  copyFileSync(join(here, "node_modules/gsap/dist/gsap.min.js"), join(take, "gsap.min.js"));
  copyFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), join(take, "geist.woff2"));
  const mp4 = join(root, "docs/demo.mp4");
  run(process.execPath, ["node_modules/hyperframes/bin/hyperframes.mjs", "render", take, "--output", mp4, "--fps", "30", "--crf", "20",
    "--video-frame-format", "png", "--quiet", "--strict"], {
    cwd: here,
    // It reports usage to HeyGen unless told not to.
    env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" },
  });
  // The README's copy plays by itself. As a GIF it came to 9 MB in 128
  // colours; animated WebP keeps the colours in a sixth of that. hqdn3d takes
  // out the recording's faint noise, which would redraw every still frame.
  const webp = join(root, "docs/demo.webp");
  run("ffmpeg", ["-y", "-loglevel", "error", "-i", mp4, "-vf", "fps=12,scale=1200:-1:flags=lanczos,hqdn3d=2:2:6:6",
    "-c:v", "libwebp_anim", "-quality", "72", "-compression_level", "5", "-loop", "0", webp]);
  for (const f of [mp4, webp]) console.log(`  ${f.slice(root.length)} ${(statSync(f).size / 1e6).toFixed(1)} MB`);
}

if (process.argv[2] !== "render") await record();
render();
