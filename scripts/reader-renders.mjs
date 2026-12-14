// Counts React component renders in the Read view per transcript poll, in the
// browser preview, with a 600-entry thread whose last run of steps grows each
// poll (src/nebula/mockReads.ts, mock.reader=long). No app changes: a stand-in
// React DevTools hook walks each committed tree and counts function
// components that ran (PerformedWork) in that commit.
//   node renders.mjs <url> <label>
import { chromium } from "playwright";

const [url, label = "run"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => {
  localStorage.setItem("mock.reader", "long");
  localStorage.setItem("observatory.paneMode", "read");
  localStorage.setItem("observatory.selection", JSON.stringify({ selectedProject: "p0", selectedSession: { Agent: "a5" } }));
  let prev = new WeakSet();
  window.__commits = [];
  window.__counting = false;
  const nameOf = (f) => f.type?.displayName || f.type?.name || "?";
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    isDisabled: false,
    inject(r) {
      this.renderers.set(1, r);
      return 1;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      const seen = new WeakSet();
      const counts = {};
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        seen.add(f);
        // FunctionComponent 0, ForwardRef 11, SimpleMemoComponent 15.
        if ((f.tag === 0 || f.tag === 11 || f.tag === 15) && !prev.has(f) && f.flags & 1) {
          const n = nameOf(f);
          counts[n] = (counts[n] ?? 0) + 1;
          // Where a row's Md or Pictures drew from: its nearest named parent.
          if (n === "Md" || n === "Pictures") {
            let up = f.return;
            while (up && !(up.tag === 0 || up.tag === 11 || up.tag === 15 || up.tag === 14)) up = up.return;
            const from = `${n} in ${up ? nameOf(up.tag === 14 ? { type: up.type.type } : up) : "?"}`;
            counts[from] = (counts[from] ?? 0) + 1;
          }
        }
        // A context's value changing redraws everything that reads it.
        if (f.tag === 10 && f.alternate && f.alternate.memoizedProps?.value !== f.memoizedProps?.value && !prev.has(f)) {
          const v = f.memoizedProps?.value;
          const was = f.alternate.memoizedProps?.value;
          const keys = v && typeof v === "object" ? Object.keys(v) : [];
          const changed = keys.filter((k) => was && v[k] !== was[k]);
          const n = `context {${keys.slice(0, 3).join(",")}} changed ${changed.join(",")}`;
          counts[n] = (counts[n] ?? 0) + 1;
        }
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
      prev = seen;
      if (window.__counting) window.__commits.push({ at: performance.now(), counts });
    },
  };
});
await page.goto(url);
// The splash, then the long thread, read in full.
await page.getByText("Product URL Slugs", { exact: true }).first().click({ timeout: 60_000 });
await page.waitForSelector(".rd-scroll .rd-reply", { timeout: 30_000 });
await page.waitForTimeout(2000);
// Find (⌘F) unfolds every turn, so all its entries are on screen.
await page.locator(".rd-scroll").focus();
await page.keyboard.press("Meta+f");
await page.waitForTimeout(10_000);
if (process.argv[4]) await page.screenshot({ path: process.argv[4] });
await page.evaluate(() => {
  window.__commits = [];
  window.__counting = true;
});
const SECONDS = 15;
await page.waitForTimeout(SECONDS * 1000);
const commits = await page.evaluate(() => window.__commits);
const rows = await page.evaluate(() => document.querySelectorAll(".rd-col > *").length);
await browser.close();

const total = {};
for (const c of commits) for (const [n, k] of Object.entries(c.counts)) total[n] = (total[n] ?? 0) + k;
const sum = Object.values(total).reduce((a, b) => a + b, 0);
const polls = SECONDS / 2.5;
const top = Object.entries(total)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 14)
  .map(([n, k]) => `${n} ${(k / polls).toFixed(1)}`);
console.log(`[${label}] ${SECONDS}s, ${polls} polls, ${commits.length} commits, ${rows} rows in the column`);
console.log(`[${label}] component renders per poll: ${(sum / polls).toFixed(1)}`);
console.log(`[${label}] by component, per poll: ${top.join(", ")}`);
// The thread's own rows: one per entry (EntryRow, after the split), or the
// parts every entry drew before it (Reply, Steps, Revealed).
const ROWS = ["EntryRow", "YouRow", "ReplyRow", "StepsRow", "Reply", "Steps", "Revealed", "Md", "Pictures"];
console.log(`[${label}] rows per poll: ${ROWS.map((n) => `${n} ${((total[n] ?? 0) / polls).toFixed(1)}`).join(", ")}`);
for (const [n, k] of Object.entries(total)) if (n.startsWith("context")) console.log(`  ${n}: ${(k / polls).toFixed(1)} per poll`);
