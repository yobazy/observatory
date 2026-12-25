// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
//
// Three ways to frame the app: the whole window to say where we are, about
// twice its size to do something, closer still to show what came of it. The
// camera is still when a click lands. `offstage` is a cut: the wait, or the
// click nobody needs to see, happens without being filmed.
const story = {
  "mock.scene": "story-film",
  "observatory.paneMode": "read",
  "observatory.sidebar.layout": JSON.stringify({ expanded: ["p1", "p2"] }),
};
const about = (film, more = {}) => ({ ...story, "mock.film": film, ...more });
const button = (page, text) => page.locator("button").filter({ hasText: text });
const inDialog = (page, text) => page.locator("[role=dialog] button, .dialog button").filter({ hasText: text }).last();

/** Three threads have stopped with a question, and you answer them on one page. */
export const decisions = {
  storage: story,
  from: { x: 1010, y: 520 },
  async before({ page, stop, pass }) {
    for (const id of [null, "a7", "menu"]) {
      await stop(id);
      await pass(0.3);
    }
    await page.locator('.app-rail button[aria-label^="Decisions"]').click();
    await page.mouse.move(1010, 520);
    await pass(1.5);
  },
  async play({ shows, page, hold, click, glide, say, look, offstage }) {
    const pick = (text) => page.locator(".rd-pick").filter({ hasText: text }).first();
    say("Five agents running. *Three* need you.");
    look(1, 640, 360, 0);
    await hold(0.9);
    look(1.39, 1280, 230);
    await hold(1.5);
    say("Answer them *together*");
    look(1.9, 962, 235);
    await hold(0.6);
    await click(button(page, /Back off, then stop/).first(), { inset: 0.3, takes: 0.5, spot: true });
    await hold(0.35);
    await offstage(() => hold(1));
    look(1.9, 962, 340, 0);
    await hold(0.7);
    await click(pick("only open orders show"), { inset: 0.3, takes: 0.4, spot: true });
    await hold(0.4);
    await offstage(async () => {
      await click(page.locator(".inbox-row").filter({ hasText: "Lighthouse Fixes" }));
      await glide({ x: 1010, y: 520 });
      await hold(0.6);
    });
    await hold(0.7);
    await click(pick("CI runs on it"), { inset: 0.3, takes: 0.4, spot: true });
    await hold(0.35);
    look(1.7, 690, 210);
    await click(page.locator(".inbox-rail-actions .btn-primary"), { takes: 0.6 });
    await hold(0.9);
    await click(inDialog(page, /^Send 2 answers/), { takes: 0.35, spot: true });
    await hold(0.3);
    await offstage(async () => {
      await glide({ x: 760, y: 330 });
      await hold(1.2);
    });
    say("Everyone's back to *work*");
    look(1.3, 0, 330, 0);
    await hold(1.9);
    await shows("No thread is waiting");
  },
};

/** Out of usage: the thread goes on in another agent. */
export const limit = {
  solo: true,
  storage: about("limit"),
  from: { x: 860, y: 440 },
  async play({ shows, hold, click, say, look, offstage, page }) {
    say("Claude hits its *limit*");
    look(1.55, 820, 400, 0);
    await hold(1.5);
    await click(button(page, /^Continue with/).first(), { takes: 0.45, spot: true });
    say("Switch agents. Keep the *context*.");
    look(2.1, 640, 205);
    await hold(1);
    await click(inDialog(page, /^Codex/), { takes: 0.35, spot: true });
    await hold(0.25);
    await offstage(() => hold(0.8));
    look(1.9, 700, 170, 0);
    await hold(1.1);
    await offstage(() => hold(1.8));
    look(2, 790, 400, 0);
    await hold(2.3);
    await shows("Picking this up from the synonym filter");
  },
};

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  home: true,
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  from: { x: 900, y: 520 },
  async before({ page, pass }) {
    await page.getByText("New task", { exact: true }).filter({ visible: true }).first().click();
    await pass(1.5);
  },
  async play({ shows, page, hold, glide, click, say, look, offstage }) {
    say("Paste your *to-do list*");
    look(1.39, 1280, 250, 0);
    await hold(0.7);
    await page.keyboard.insertText("- cart badge on storefront shows the wrong count\n- fix the pricing link on the marketing site\n- add dark mode to the admin dashboard\n- book the dentist");
    look(1.7, 820, 330);
    await hold(1.1);
    await click(button(page, /^Open in Dispatch/).first(), { takes: 0.4, spot: true });
    await hold(0.2);
    await offstage(async () => {
      await hold(0.5);
      await click(button(page, /^Route 4 items/).first());
      await glide({ x: 640, y: 470 });
      await hold(1.8);
    });
    say("Each one finds its *project*");
    look(1.6, 640, 230, 0);
    await hold(1.6);
    look(1.6, 640, 520, 0.6);
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(0, 14);
      await hold(1 / 60);
    }
    await hold(1.1);
    await click(button(page, /^Dispatch$/).last(), { takes: 0.45, spot: true });
    await hold(0.25);
    await offstage(async () => {
      await glide({ x: 900, y: 600 });
      await hold(2.4);
    });
    say("*Three* for the agents. One for you.");
    look(1.42, 1280, 238, 0);
    await hold(2.5);
    await shows("3 running");
  },
};

/** An agent shows before and after: enlarge one, and say what to change on it. */
export const pictures = {
  // The zoom settles a frame sooner or later each time, so one browser shoots it all.
  solo: true,
  storage: about("pictures"),
  from: { x: 900, y: 500 },
  async play({ shows, page, hold, glide, click, say, look, type, offstage }) {
    say("Point at what should *change*");
    look(1.6, 820, 290, 0);
    await hold(1.2);
    await click(page.locator(".rd-pics img").last(), { inset: 0.5 });
    look(1.45, 760, 330);
    await hold(0.9);
    const big = await page.locator(".rd-big img, .rd-enlarged img").last().boundingBox();
    look(2.1, 985, 440);
    await click({ boundingBox: async () => ({ x: big.x + big.width * 0.79, y: big.y + big.height * 0.79, width: 0, height: 0 }) }, { takes: 0.55 });
    await hold(0.25);
    await type("Put the total on the button");
    await hold(0.35);
    await page.keyboard.press("Enter");
    // Still first: a button aimed at while it moves is somewhere else in the next take.
    await offstage(() => hold(0.8));
    look(1.7, 740, 400, 0);
    await hold(0.3);
    await click(button(page, /^Send 1 comment/).first(), { takes: 0.4, spot: true });
    await hold(0.35);
    await offstage(async () => {
      await hold(0.5);
      await click(page.getByLabel("Shrink the picture"));
      await glide({ x: 1000, y: 430 });
      for (let i = 0; i < 24; i++) {
        await page.mouse.wheel(0, 40);
        await hold(1 / 60);
      }
      await hold(2.6);
    });
    say("The total is *on the button*");
    look(1.75, 740, 230, 0);
    await hold(0.9);
    look(2.8, 830, 280, 0.6);
    await hold(2.2);
    await shows("The total is on the button now.");
  },
};

/** Review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  storage: { ...about("review"), "observatory.inspector.main": JSON.stringify({ open: true, tab: "pr" }) },
  from: { x: 900, y: 470 },
  async play({ shows, page, hold, glide, click, say, look, offstage }) {
    say("Two comments. One *failed check*.");
    look(1.65, 1280, 250, 0);
    await hold(2);
    say("Send *all three* to the agent");
    look(1.65, 1280, 520);
    await hold(0.6);
    await click(button(page, /to the agent$/).first(), { takes: 0.45, spot: true });
    await hold(0.4);
    await offstage(async () => {
      await glide({ x: 1000, y: 420 });
      await hold(5);
    });
    say("Fixed, passing and *approved*");
    look(1.45, 1280, 235, 0);
    await hold(1.8);
    await click(button(page, /^Merge$/).last(), { takes: 0.45, spot: true });
    look(1.45, 800, 235);
    await hold(0.75);
    await click(inDialog(page, /^Merge$/), { takes: 0.4, spot: true });
    await hold(0.3);
    await offstage(async () => {
      await hold(0.6);
      // It may offer to clean up the branch, by when it last read it. Not now.
      const later = page.locator("[role=dialog] button, .dialog button").filter({ hasText: /^Cancel$/ });
      if (await later.count()) await click(later.last());
      await glide({ x: 1010, y: 400 });
      await hold(0.6);
    });
    say("*Merged*");
    look(1.65, 1280, 200, 0);
    await hold(1.5);
    await shows("Merged");
    if (await page.getByText("Clean up stock-badge?").count()) throw new Error("it ends on a question");
  },
};

/** The same threads, in a phone's browser. */
export const phone = {
  phone: true,
  storage: about("phone", { "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) }),
  from: { x: 200, y: 400 },
  async before({ page, stop, pass }) {
    await stop("menu");
    await pass(1);
    await page.locator(".sidebar").getByText("Orders Command Menu").first().click();
    await pass(2.5);
  },
  async play({ shows, page, hold, click, say, offstage }) {
    say("Answer from your *phone*");
    await hold(1.4);
    await click(page.locator(".rd-pick").filter({ hasText: "it opens on the newest" }).first(), { inset: 0.3 });
    await hold(0.5);
    await click(button(page, /^Confirm/).first());
    await hold(1.7);
    await shows("Getting ready");
  },
};

/** What it's called, and where to get it. */
export const end = { card: 3.2 };

/** Threads in tabs, and a search across them: a clip for the README only. */
export const tools = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ searchIndexAsked: true }) },
  from: { x: 700, y: 420 },
  async play({ shows, page, hold, glide, click, say, look, type }) {
    say("Keep threads in *tabs*");
    look(1, 640, 0, 0);
    await hold(0.5);
    await page.keyboard.down("Alt");
    await click(page.locator(".sidebar").getByText("Cart Sync Retries", { exact: true }).first());
    await hold(0.25);
    await click(page.locator(".sidebar").getByText("Invoice Webhooks", { exact: true }).first());
    await page.keyboard.up("Alt");
    look(1.39, 1280, 0);
    await glide({ x: 760, y: 420 }, 0.5);
    await hold(1);
    say("Search what Claude and Codex *said*");
    await page.keyboard.press("Meta+k");
    look(1.75, 640, 200);
    await hold(0.3);
    await type("?cache", 4);
    await hold(2.4);
    await shows("2 matches");
  },
};

/** The film, in order, and the clips that are only in the README. */
export const FILM = ["decisions", "limit", "dispatch", "pictures", "review", "phone", "end"];
export const CLIPS = ["tools"];
