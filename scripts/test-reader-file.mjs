// Run with node scripts/test-reader-file.mjs (requires Playwright Chromium).
import assert from "node:assert/strict";
import { startPreview } from "./lib/preview.mjs";

const preview = await startPreview();
try {
  const page = await preview.open({ storage: { "observatory.paneMode": "read" }, viewport: { width: 1280, height: 720 } });
  await page.getByText("Product URL Slugs", { exact: true }).first().click();
  const link = page.locator('.rd-md [data-path="/mnt/data/Nebula-Attention-Hub.md"]');
  const tab = page.getByRole("tab", { name: "Nebula-Attention-Hub.md" });
  const reply = page.locator(".reader textarea[aria-autocomplete=list]");
  const brief = page.getByRole("heading", { name: "Checkout redesign" });
  await link.scrollIntoViewIfNeeded();
  await reply.focus();
  // Leave the end of the thread, where Reader follows the last line.
  await link.hover();
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(350);
  const scroll = () => link.evaluate((el) => el.closest(".rd-scroll").scrollTop);
  const before = await scroll();
  assert.ok(before > 0);
  for (const modifier of ["Meta", "Control"]) {
    await link.click({ modifiers: [modifier] });
    await tab.waitFor();
    assert.equal(await reply.evaluate((el) => el === document.activeElement), true);
    assert.equal(await scroll(), before);
    assert.equal(await brief.count(), 0);
    assert.equal(await tab.count(), 1);
    if (modifier === "Meta") {
      await page.getByRole("button", { name: "Close Nebula-Attention-Hub.md" }).click();
      await tab.waitFor({ state: "detached" });
      await reply.focus();
    }
  }
  await tab.click();
  await brief.waitFor();
  await page.keyboard.press("Escape");
  await brief.waitFor({ state: "hidden" });
  await link.click();
  await brief.waitFor();
} finally {
  await preview.close();
}
