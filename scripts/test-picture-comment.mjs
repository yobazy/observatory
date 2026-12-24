// Run with node scripts/test-picture-comment.mjs (requires Playwright Chromium).
import assert from "node:assert/strict";
import { startPreview } from "./lib/preview.mjs";

const preview = await startPreview();
try {
  const page = await preview.open({ storage: { "observatory.paneMode": "read" }, viewport: { width: 1440, height: 900 } });
  await page.getByText("Product URL Slugs", { exact: true }).first().click();
  const picture = page.locator(".rd-big");
  const note = page.locator(".comment-box textarea");
  const reply = page.locator(".reader textarea[aria-autocomplete=list]");

  for (const draft of ["", "Move this label"]) {
    await page.locator(".rd-pic").first().click();
    await picture.locator("img").first().click();
    await note.fill(draft);
    await reply.click();
    assert.equal(await reply.evaluate((el) => el === document.activeElement), true, "the reply box takes focus");
    if (draft) {
      assert.equal(await picture.isVisible(), true, "a draft keeps the picture open");
      assert.equal(await note.inputValue(), draft);
    } else {
      assert.equal(await picture.count(), 0, "an empty comment lets the picture close");
    }
  }
} finally {
  await preview.close();
}
