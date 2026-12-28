// Takes a page one frame at a time, so a film of it is as smooth and as sharp
// as we like however slowly it draws. Playwright's clock stands in for Date,
// timers and requestAnimationFrame; CSS and WAAPI animations don't follow it,
// so each is paused as it starts and moved on by hand.
import { writeFileSync } from "node:fs";

export const FPS = 60;

/** Runs in the page: move every animation on by `dt` ms, once what the frame
 *  set off has come in. Pictures and lazy code load in real time, which the
 *  stopped clock knows nothing of. Gives back how much is on the page. */
async function stepAnimations(dt) {
  const tick = () => new Promise((r) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = r;
    port2.postMessage(0);
  });
  for (let i = 0; i < 3; i++) await tick();
  const loading = [...document.images].filter((i) => !i.complete);
  if (loading.length) {
    await Promise.all(loading.map((i) => i.decode().catch(() => {})));
    await tick();
  }
  const seen = (window.__film ??= new WeakMap());
  for (const a of document.getAnimations()) {
    let at = seen.get(a);
    if (at === undefined) {
      a.pause();
      at = Math.max(0, Number(a.currentTime ?? 0));
      // One already past its start by a real-time blink starts from its start.
      if (at < 200) at = 0;
    } else at += dt * a.playbackRate;
    seen.set(a, at);
    const end = Number(a.effect?.getComputedTiming().endTime ?? Infinity);
    if (at >= end) a.finish();
    else a.currentTime = at;
  }
  return document.body.textContent.length;
}

/** Moves the page on a frame at a time. Frames from `from` up to `to` are kept
 *  in `dir` (or one in `every`), `density` pixels to one; the rest only pass, which is quick. */
export async function camera(page, { dir, from, to, density, every = 1 }) {
  const cdp = await page.context().newCDPSession(page);
  const { width, height } = page.viewportSize();
  let n = 0;
  let owed = 0;
  const seen = [];
  async function pass() {
    // The clock takes whole ms: 17, 16, 17 keeps it at 60 a second.
    owed += 1000 / FPS;
    const ms = Math.round(owed);
    owed -= ms;
    await page.clock.runFor(ms);
    seen.push(await page.evaluate(stepAnimations, ms));
  }
  async function frame() {
    await pass();
    if (n >= from && n < to && n % every === 0) {
      // The clip's scale is what makes it draw at full size: without it the
      // picture is 1x, whatever the page's own density.
      const clip = { x: 0, y: 0, width, height, scale: density };
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip });
      writeFileSync(`${dir}/${String(n).padStart(5, "0")}.png`, Buffer.from(data, "base64"));
    }
    n++;
  }
  return { pass, frame, seen, count: () => n, now: () => n / FPS };
}
