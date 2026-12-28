#!/usr/bin/env node
// Retakes the README's and docs/FEATURES.md's pictures, and the cover every
// release page leads with, from the browser preview's made-up data (never
// real sessions):
//
//   node scripts/screenshots.mjs          the pictures, then the demo video
//   node scripts/screenshots.mjs stills   just the pictures
//   node scripts/screenshots.mjs demo     just the demo (scripts/demo/make.mjs)
//
// Pictures are 2x JPEGs, through ffmpeg, so this runs on a Mac or Linux. A
// step that can't find what it's looking for stops the run: fix the step
// rather than ship an old picture. Run it before every release, so the pages
// show the app as it ships.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { button, root, run, startPreview } from "./lib/preview.mjs";

const only = process.argv[2];
if (only && only !== "stills" && only !== "demo") {
  console.error(`unknown option: ${only} (stills or demo)`);
  process.exit(2);
}
const VIEW = { width: 1280, height: 800 };
/** The rail and sidebar's width, and the status bar's height. */
const SIDE = 361;
const FOOT = 24;

async function stills() {
  const tmp = mkdtempSync(join(tmpdir(), "observatory-shots-"));
  const preview = await startPreview();
  const rail = (page, name) => page.locator(`.app-rail button[aria-label^="${name}"]`);
  /** `pane` leaves the rail and the sidebar out, so what's in the picture
   *  stays readable at the README's width. */
  async function still(page, name, { dir = "docs/screenshots", pane = false } = {}) {
    const png = join(tmp, `${name}.png`);
    // No focus ring or hover card left from the last click.
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(VIEW.width - 2, VIEW.height / 2);
    await page.waitForTimeout(900);
    const { width, height } = page.viewportSize();
    const clip = pane && { x: SIDE, y: 0, width: width - SIDE, height: height - FOOT };
    await page.screenshot({ path: png, ...(clip ? { clip } : {}) });
    run("ffmpeg", ["-y", "-loglevel", "error", "-i", png, "-q:v", "4", join(root, dir, `${name}.jpg`)]);
    console.log(`  ${dir}/${name}.jpg`);
  }
  // Left long enough for the demo's own notices to go.
  const open = (storage = {}, more = {}) => preview.open({ viewport: VIEW, settle: 10_000, storage, ...more });
  try {
    const main = await open();
    await still(main, "sessions");
    await main.getByText("Sync Retry Backoff", { exact: true }).first().click();
    await button(main, "Read").first().click();
    // Wide enough that the thread's name and its buttons fit on one line.
    await main.setViewportSize({ width: 1560, height: 940 });
    // The reply's end: its Needs you box and verdict.
    await main.getByText("Needs you", { exact: true }).last().scrollIntoViewIfNeeded();
    await still(main, "read", { pane: true });
    await main.setViewportSize(VIEW);
    await main.getByText("Sequential Cart Sync", { exact: true }).first().click();
    await main.keyboard.press("Alt+Meta+i");
    await main.locator("button,[role=tab]").filter({ hasText: /^\s*PR\s*$/ }).first().click();
    // As for read: the panel beside it takes room from the thread's bar.
    await main.setViewportSize({ width: 1400, height: 875 });
    await still(main, "pull-request", { pane: true });
    await main.setViewportSize(VIEW);
    await main.keyboard.press("Alt+Meta+i");
    await main.keyboard.press("Meta+u");
    const budget = main.locator('input[placeholder="none"]');
    await budget.first().fill("40");
    await budget.first().press("Enter");
    await budget.last().fill("300");
    await budget.last().press("Enter");
    // The notice that a budget is nearly spent.
    await main.waitForTimeout(8000);
    // Tall enough for the tiles at the top and the budgets under them.
    await main.setViewportSize({ width: 1280, height: 1190 });
    await main.evaluate(() => document.querySelectorAll("*").forEach((el) => el.scrollTop && !el.closest(".app-rail") && (el.scrollTop = 0)));
    await still(main, "usage", { pane: true });

    const home = await open({}, { home: true });
    await home.keyboard.type("In storefront, make cart sync retry when the API times out");
    await still(home, "home", { dir: "docs/release" });

    const story = await open({ "mock.scene": "story", "observatory.paneMode": "read" });
    await story.evaluate(() => dispatchEvent(new Event("story:ask")));
    await story.getByText("Cart Sync Retries", { exact: true }).first().click();
    await story.getByText("How should a failed cart sync retry?").first().waitFor();
    await still(story, "cover", { dir: "docs/release" });

    const asks = await open({ "mock.scene": "story-decisions" });
    await asks.evaluate(() => dispatchEvent(new Event("story:ask")));
    await rail(asks, "Decisions").click();
    await asks.getByText("Lighthouse Fixes").last().click();
    for (const pick of ["Commit & push", "Load it after the page"]) await asks.getByText(pick, { exact: true }).last().click();
    // Decisions has the page to itself, with no sidebar to leave out.
    await still(asks, "decisions");

    const light = await open({}, { colorScheme: "light" });
    await light.keyboard.press("Meta+,");
    await button(light, "Light").first().click();
    await still(light, "settings");
  } finally {
    await preview.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (only !== "demo") await stills();
if (only !== "stills") run(process.execPath, ["scripts/demo/make.mjs"]);
