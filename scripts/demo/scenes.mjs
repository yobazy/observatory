// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
//
// One morning: five threads, three with a question; one out of usage; then a
// to-do list, whose three tasks are the ones you comment on, merge and answer
// from the phone. The app's window is small, so its text is large on film, and
// each shot shows one whole part of it (`look`). The camera is still when a
// click lands. `offstage` is a cut: the wait, or the click nobody needs to
// see, happens without being filmed.
const story = {
  "mock.scene": "story-film",
  "observatory.paneMode": "read",
  "observatory.sidebar.layout": JSON.stringify({ expanded: ["p1", "p2"] }),
};
const about = (film, more = {}) => ({ ...story, "mock.film": film, ...more });
const button = (page, text) => page.locator("button").filter({ hasText: text });
const dialog = (page) => page.locator("[role=dialog], .dialog").last();
const inDialog = (page, text) => page.locator("[role=dialog] button, .dialog button").filter({ hasText: text }).last();
/** Where the thread is, right of the sidebar. */
const PANE = 360;

/** A dialog, less its border: the shot has one of its own. */
const inside = async (page) => {
  const b = await dialog(page).boundingBox();
  return { x: b.x + 2, y: b.y + 2, width: b.width - 4, height: b.height - 4 };
};

/** Three threads have stopped with a question, and you answer them on one page. */
export const decisions = {
  view: { width: 1480, height: 760 },
  storage: { ...story, "observatory.width.river": "560" },
  async before({ page, stop, pass }) {
    for (const id of ["a4", "a7", "menu"]) {
      await stop(id);
      await pass(0.3);
    }
    await page.locator('.app-rail button[aria-label^="Decisions"]').click();
    await page.mouse.move(900, 750);
    await pass(1.5);
  },
  async play({ shows, page, hold, click, glide, say, look, mark, offstage, around }) {
    const rows = await page.locator(".inbox-row").all();
    const list = await rows[0].boundingBox();
    const pane = { x: list.x - 10, y: 0, width: 880, height: 448 };
    say("Five coding agents. *Three* need you.");
    look(pane);
    await hold(0.3);
    await mark(rows.slice(0, 3), { lasts: 1.5, gap: 0.09 });
    await hold(1.5);
    look({ x: list.x + list.width + 6, y: 118, width: 594, height: 316 }, { takes: 0.42 });
    await hold(0.7);
    await click(page.locator(".rd-pick").filter({ hasText: "only open orders show" }).first(), { inset: 0.75 });
    await hold(0.4);
    await offstage(() => hold(0.1));
    say("Answer *all three* at once.");
    look({ x: list.x - 10, y: 38, width: list.width + 20, height: 312 });
    await hold(0.6);
    await click(button(page, /^Pick recommended/).first(), { inset: 0.85 });
    await hold(0.9);
    await click(page.locator(".inbox-rail-actions .btn-primary"), { inset: 0.85, takes: 0.2, cut: true });
    await offstage(() => hold(0.4));
    look(await inside(page));
    await hold(1.1);
    await click(inDialog(page, /^Send 3 answers/), { inset: 0.85, cut: true });
    await offstage(async () => {
      await glide({ x: 900, y: 750 });
      await hold(1.4);
    });
    say("All three *back to work*.");
    const named = (text) => page.locator(".sidebar").getByText(text, { exact: true }).first();
    const three = await around([named("Invoice Webhooks"), named("Orders Command Menu")], { top: 14, bottom: 34 });
    look({ ...three, x: 46, width: list.x - 66 });
    await hold(1.7);
    await shows("No thread is waiting");
  },
};

/** Out of usage: the thread goes on in another agent. */
export const limit = {
  solo: true,
  view: { width: 1040, height: 470 },
  storage: about("limit"),
  async play({ shows, hold, click, say, look, offstage, page }) {
    say("Claude hits its *limit*.");
    look({ x: PANE, y: 0, width: 680, height: 296 });
    await hold(1.5);
    await click(button(page, /^Continue with/).first(), { from: { x: -90, y: 4 }, cut: true });
    await offstage(() => hold(0.4));
    look(await inside(page));
    await hold(1.1);
    await click(inDialog(page, /^Codex/), { inset: 0.8, from: { x: -60, y: 40 }, cut: true });
    await offstage(() => hold(3.4));
    say("*Codex* picks up where Claude stopped.");
    look({ x: PANE, y: 0, width: 680, height: 296 });
    await hold(2.4);
    await shows("Picking this up from the synonym filter");
  },
};

const TODO = "- put the order summary beside the storefront checkout form\n- show when storefront items are nearly sold out\n- open the admin dashboard's orders menu faster\n- book the dentist";

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  home: true,
  view: { width: 1040, height: 612 },
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  async before({ page, pass }) {
    await page.getByText("New task", { exact: true }).filter({ visible: true }).first().click();
    await pass(1.5);
  },
  async play({ shows, page, hold, click, say, look, offstage, around }) {
    say("Next up: your *to-do list*.");
    look({ x: PANE, y: 50, width: 680, height: 396 });
    await hold(0.7);
    await page.keyboard.insertText(TODO);
    await hold(1.4);
    await click(button(page, /^Open in Dispatch/).first(), { inset: 0.85, cut: true });
    await offstage(async () => {
      await hold(0.5);
      await click(button(page, /^Route 4 items/).first());
      await hold(1.8);
    });
    say("Each task finds its *place*.");
    const items = await dialog(page).locator("textarea").all();
    const top = async (i) => (await items[i].boundingBox()).y;
    const box = await inside(page);
    look({ ...box, y: (await top(0)) - 12, height: (await top(1)) - (await top(0)) + 136 });
    await hold(1.4);
    await offstage(async () => {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 30; i++) {
        await page.mouse.wheel(0, 30);
        await hold(1 / 60);
      }
    });
    look({ ...box, y: (await top(2)) - 12, height: box.y + box.height - (await top(2)) + 12 });
    await hold(1.3);
    await click(button(page, /^Dispatch$/).last(), { inset: 0.85, cut: true });
    await offstage(() => hold(2.4));
    say("*Three* for the agents. One for you.");
    look({ x: PANE, y: 0, width: 680, height: 442 });
    await hold(2.3);
    await shows("3 running");
  },
};

/** The first task: enlarge what the agent made, and say what to change on it. */
export const pictures = {
  // The zoom settles a frame sooner or later each time, so one browser shoots it all.
  solo: true,
  // It comes close to the pictures.
  finer: 2,
  view: { width: 1040, height: 612 },
  storage: about("pictures"),
  async play({ page, hold, click, say, look, type, offstage, shows, around }) {
    say("~Checkout.~ Point at what should *change*.");
    look(await around(await page.locator(".rd-pics img").all(), { pad: 16, bottom: 38 }));
    await hold(1);
    await offstage(async () => {
      await click(page.locator(".rd-pics img").last());
      await hold(0.9);
    });
    const big = await page.locator(".rd-big img, .rd-enlarged img").last().boundingBox();
    /** The button and what's above it: the same part of either picture. */
    const total = (b) => ({ x: b.x + b.width * 0.4, y: b.y + b.height * 0.47, width: b.width * 0.6, height: b.height * 0.41 });
    const pin = { x: big.x + big.width * 0.76, y: big.y + big.height * 0.8 };
    look(total(big));
    await hold(0.5);
    await click({ boundingBox: async () => ({ ...pin, width: 0, height: 0 }) }, { from: { x: 30, y: -30 }, cut: true });
    await offstage(() => hold(0.3));
    look({ x: pin.x - 196, y: pin.y - 118, width: 508, height: 256 });
    await hold(0.2);
    await type("Put the total on the button");
    await hold(0.5);
    await page.keyboard.press("Enter");
    await offstage(() => hold(0.8));
    look(await around(button(page, /^Send 1 comment/).first(), { left: 300, right: 16, top: 170, bottom: 14 }), { full: true });
    await hold(0.5);
    await click(button(page, /^Send 1 comment/).first(), { inset: 0.85, cut: true });
    /** The last picture in the thread. */
    const redrawn = async () => {
      let last;
      for (const img of await page.locator("img").all()) if (((await img.boundingBox())?.width ?? 0) > 200) last = img;
      return last;
    };
    await offstage(async () => {
      await hold(0.5);
      await click(page.getByLabel("Shrink the picture"));
      await page.mouse.move(700, 20);
      await hold(3);
      await redrawn().then((l) => l.evaluate((el) => el.scrollIntoView({ block: "center" })));
      await hold(0.5);
    });
    // The same part of the new picture: only the button differs.
    const b = await (await redrawn()).boundingBox();
    say("One note, and it's *done*.");
    look(total(b));
    await hold(1.7);
    await shows("The total is on the button now.");
  },
};

/** The second task: review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  view: { width: 1400, height: 640 },
  storage: { ...about("review"), "observatory.inspector.main": JSON.stringify({ open: true, tab: "pr", width: 640 }) },
  async play({ shows, page, hold, click, say, look, offstage }) {
    const panel = { x: 760, y: 110, width: 640, height: 244 };
    say("~Stock badge.~ Two comments, one *failed check*.");
    look(panel);
    await hold(1.7);
    await offstage(() => hold(0.1));
    say("Send *all three* to the agent.");
    look({ x: 760, y: 352, width: 640, height: 262 });
    await hold(1);
    await click(button(page, /to the agent$/).first(), { inset: 0.85, cut: true });
    await offstage(() => hold(5));
    say("Fixed, passing, *approved*.");
    look({ ...panel, height: 220 });
    await hold(1.6);
    await click(button(page, /^Merge$/).last(), { inset: 0.85, cut: true });
    await offstage(() => hold(0.4));
    look(await inside(page));
    await hold(0.7);
    await click(inDialog(page, /^Merge$/), { inset: 0.85, cut: true });
    await offstage(async () => {
      await hold(0.6);
      // It may offer to clean up the branch, by when it last read it. Not now.
      const later = inDialog(page, /^Cancel$/);
      if (await later.count()) await click(later);
      await hold(0.6);
    });
    say("*Merged.*");
    look({ ...panel, height: 160 });
    await hold(1.4);
    await shows("Merged");
    if (await page.getByText("Clean up stock-badge?").count()) throw new Error("it ends on a question");
  },
};

/** The third task, in a phone's browser. */
export const phone = {
  phone: true,
  storage: about("phone", { "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) }),
  async before({ page, stop, pass }) {
    await stop("menu");
    await pass(1);
    await page.locator(".sidebar").getByText("Orders Menu Speed").first().click();
    await pass(2.5);
  },
  async play({ shows, page, hold, click, say }) {
    say("~Orders menu.~ Answer from your *phone*.");
    await hold(1.3);
    await click(page.locator(".rd-pick").filter({ hasText: "it opens on the newest" }).first());
    await hold(0.5);
    await click(button(page, /^Confirm/).first());
    await hold(1.5);
    await shows("Getting ready");
  },
};

/** What it's called, and what it's for. */
export const end = { card: 3 };

/** Threads in tabs, and a search across them: a clip for the README only. */
export const tools = {
  view: { width: 1040, height: 612 },
  storage: { ...story, "observatory.prefs": JSON.stringify({ searchIndexAsked: true }) },
  async play({ shows, page, hold, click, say, look, type }) {
    say("Keep threads in *tabs*.");
    look({ x: 0, y: 0, width: 1040, height: 526 });
    await hold(0.5);
    await page.keyboard.down("Alt");
    await click(page.locator(".sidebar").getByText("Cart Sync Retries", { exact: true }).first());
    await hold(0.25);
    await click(page.locator(".sidebar").getByText("Invoice Webhooks", { exact: true }).first());
    await page.keyboard.up("Alt");
    await hold(1.4);
    say("Search what Claude and Codex *said*.");
    await page.keyboard.press("Meta+k");
    look({ x: 200, y: 40, width: 640, height: 400 }, { takes: 0.45 });
    await hold(0.3);
    await type("?cache", 4);
    await hold(2.4);
    await shows("2 matches");
  },
};

/** The film, in order, and the clips that are only in the README. */
export const FILM = ["decisions", "limit", "dispatch", "pictures", "review", "phone", "end"];
export const CLIPS = ["tools"];
