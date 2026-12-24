// Run with Playwright Chromium installed: node --test tests/browser/momentDrag.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { startPreview } from "../../scripts/lib/preview.mjs";

test("a new moment stays in its corner after Escape interrupts the previous drag", async (t) => {
  const preview = await startPreview();
  t.after(() => preview.close());
  const page = await preview.open({ reducedMotion: "reduce" });
  const header = page.locator(".moment-head");
  const mark = async () => {
    await page.keyboard.press("Meta+Shift+m");
    await header.hover();
    return header.boundingBox();
  };

  const corner = await mark();
  await page.mouse.down();
  await page.mouse.move(180, 140);
  assert.notDeepEqual(await header.boundingBox(), corner, "the drag moved the first card");

  // Release only after the captured element is gone. It can miss pointerup
  // and lostpointercapture, leaving the same mouse in the old drag.
  await page.keyboard.press("Escape");
  await header.waitFor({ state: "detached" });
  await page.mouse.up();

  await mark();
  await page.mouse.move(corner.x + 30, corner.y + corner.height / 2);
  assert.deepEqual(await header.boundingBox(), corner, "hovering must not drag the new card");
});
