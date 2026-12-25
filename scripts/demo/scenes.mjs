// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
//
// One morning: five threads, three with a question. Then a to-do list, and
// what comes of its three tasks: one runs out of usage and goes on in Codex,
// one you comment on, one you merge. The app's window is small, so its text is
// large on film, and each shot shows one whole part of it (`look`). The camera
// is still when a click lands. `offstage` is a cut: the wait, or the click
// nobody needs to see, happens without being filmed.
const story = {
  "mock.scene": "story-film",
  "observatory.paneMode": "read",
  "observatory.sidebar.layout": JSON.stringify({ expanded: ["p1", "p2"] }),
};
/** Without the pet, which would sit half in a shot. */
const about = (film, more = {}) => ({ ...story, "mock.film": film, "observatory.prefs": JSON.stringify({ pet: false }), ...more });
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
  storage: story,
  async before({ page, stop, pass }) {
    for (const id of ["a4", "a7", "menu"]) {
      await stop(id);
      await pass(0.3);
    }
    await page.mouse.move(900, 750);
    await pass(1.5);
  },
  async play({ shows, page, hold, click, glide, say, look, mark, offstage, around }) {
    const named = (text) => page.locator(".sidebar").getByText(text, { exact: true }).first();
    const five = await around([named("Search Synonyms"), named("Orders Command Menu")], { top: 14, bottom: 34 });
    const threads = { ...five, x: 46, width: 314 };
    say("Five coding agents. *Three* need you.");
    look(threads, { beside: true });
    await hold(0.5);
    await mark(["Invoice Webhooks", "Lighthouse Fixes", "Orders Command Menu"].map((t) => page.locator(".sidebar .agent-row, .sidebar [role=treeitem], .sidebar button").filter({ hasText: t }).first()), { lasts: 1.2, gap: 0.09 });
    await hold(1.2);
    await offstage(async () => {
      await page.locator('.app-rail button[aria-label^="Decisions"]').click();
      await hold(1);
    });
    const list = await page.locator(".inbox-row").first().boundingBox();
    say("Answer *all three* at once.");
    look({ x: list.x - 10, y: 38, width: list.width + 20, height: 330 }, { beside: true });
    await hold(0.5);
    await click(button(page, /^Pick recommended/).first(), { inset: 0.93 });
    await hold(0.9);
    await click(page.locator(".inbox-rail-actions .btn-primary"), { inset: 0.9, takes: 0.2, cut: true });
    await offstage(() => hold(0.4));
    look(await inside(page), { own: true });
    await hold(1);
    await click(inDialog(page, /^Send 3 answers/), { inset: 0.88, cut: true });
    await offstage(async () => {
      await glide({ x: 900, y: 750 });
      await hold(1.4);
    });
    say("All five *working*.");
    look(threads, { beside: true });
    await hold(1.4);
    await shows("No thread is waiting");
  },
};

const TODO = "- storefront: order summary beside checkout\n- storefront: badge when nearly sold out\n- admin-dashboard: faster orders menu\n- book the dentist";

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  home: true,
  view: { width: 1040, height: 612 },
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  async play({ shows, page, hold, click, say, look, offstage }) {
    say("Paste your *to-do list*.");
    look({ x: PANE, y: 102, width: 680, height: 343 });
    await hold(0.5);
    await page.keyboard.insertText(TODO);
    await hold(1.4);
    await click(button(page, /^Open in Dispatch/).first(), { inset: 0.88, cut: true });
    await offstage(async () => {
      await hold(0.5);
      await click(button(page, /^Route 4 items/).first());
      await hold(1.8);
      const box = await inside(page);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 30; i++) {
        await page.mouse.wheel(0, 30);
        await hold(1 / 60);
      }
    });
    say("Observatory finds the *right project*.");
    const box = await inside(page);
    const third = await dialog(page).locator("textarea").nth(2).boundingBox();
    look({ ...box, y: third.y - 12, height: box.y + box.height - third.y + 12 }, { own: true });
    await hold(1.4);
    await click(button(page, /^Dispatch$/).last(), { inset: 0.88, cut: true });
    await offstage(() => hold(2.4));
    say("*Three* for the agents. One for you.");
    look({ x: PANE, y: 0, width: 680, height: 343 });
    await hold(1.2);
    look({ x: PANE, y: 100, width: 680, height: 343 }, { takes: 0.5 });
    await hold(1.3);
    await shows("3 running");
  },
};

/** The orders menu: Claude is out of usage, so the thread goes on in Codex. */
export const limit = {
  solo: true,
  view: { width: 1040, height: 438 },
  storage: about("limit", { "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) }),
  async play({ shows, hold, click, glide, say, look, offstage, page }) {
    const pane = { x: PANE, y: 0, width: 680, height: 318 };
    say("~Orders menu.~ Claude hits its *limit*.");
    look(pane, { own: true });
    await hold(1.3);
    await click(button(page, /^Continue with/).first(), { from: { x: -90, y: 4 }, cut: true });
    await offstage(() => hold(0.4));
    look(await inside(page), { own: true });
    await hold(0.9);
    await click(inDialog(page, /^Codex/), { inset: 0.8, from: { x: -60, y: 40 }, cut: true });
    await offstage(async () => {
      await glide({ x: 420, y: 12 });
      await hold(3.2);
    });
    say("Same checkout. *Codex* takes over.");
    look(pane, { own: true });
    await hold(2.1);
    await shows("Picking this up where Claude stopped");
  },
};

/** The checkout: enlarge what the agent made, and say what to change on it. */
export const pictures = {
  // The zoom settles a frame sooner or later each time, so one browser shoots it all.
  solo: true,
  // It comes close to the pictures.
  finer: 2,
  view: { width: 1040, height: 612 },
  storage: about("pictures"),
  async play({ page, hold, click, say, look, type, offstage, shows, around }) {
    /** Where a picture is: its box may have room around it. */
    const drawn = async (img) => {
      const b = await img.boundingBox();
      const shape = await img.evaluate((el) => el.naturalWidth / el.naturalHeight);
      const [width, height] = b.width / b.height > shape ? [b.height * shape, b.height] : [b.width, b.width / shape];
      return { x: b.x + (b.width - width) / 2, y: b.y + (b.height - height) / 2, width, height };
    };
    /** The button and the total above it: the same part of any picture. */
    const total = (b) => ({ x: b.x + b.width * 0.535, y: b.y + b.height * 0.5, width: b.width * 0.45, height: b.height * 0.36 });
    say("~Checkout.~ Point at what should *change*.");
    const both = await around(await page.locator(".rd-pics img").all(), { pad: 10, bottom: 34 });
    look(both, { own: true });
    await hold(1.3);
    look(total(await drawn(page.locator(".rd-pics img").last())), { takes: 0.45 });
    await hold(0.45);
    await offstage(async () => {
      await click(page.locator(".rd-pics img").last());
      await hold(0.9);
    });
    const big = await drawn(page.locator(".rd-big img, .rd-enlarged img").last());
    const pin = { x: big.x + big.width * 0.76, y: big.y + big.height * 0.8 };
    look(total(big));
    await hold(0.3);
    await click({ boundingBox: async () => ({ ...pin, width: 0, height: 0 }) }, { from: { x: 60, y: 30 }, cut: true });
    await offstage(() => hold(0.3));
    look({ x: pin.x - 312, y: pin.y - 180, width: 624, height: 315 });
    await hold(0.2);
    await type("Put the total on the button");
    await hold(0.5);
    /** The last picture in the thread. */
    const redrawn = async () => {
      let last;
      for (const img of await page.locator("img").all()) if (((await img.boundingBox())?.width ?? 0) > 200) last = img;
      return last;
    };
    await offstage(async () => {
      await page.keyboard.press("Enter");
      await hold(0.8);
      await click(button(page, /^Send 1 comment/).first());
      await hold(0.5);
      await click(page.getByLabel("Shrink the picture"));
      await page.mouse.move(700, 20);
      await hold(3);
      await redrawn().then((l) => l.evaluate((el) => el.scrollIntoView({ block: "center" })));
      await hold(0.5);
    });
    // Only the button differs.
    say("One note, and it's *done*.");
    look(total(await drawn(await redrawn())));
    await hold(1.6);
    await shows("The total is on the button now.");
  },
};

/** The orders menu again: its question, answered in a phone's browser. */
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
    await hold(1.2);
    await click(page.locator(".rd-pick").filter({ hasText: "it opens on the newest" }).first());
    await hold(0.4);
    await click(button(page, /^Confirm/).first());
    await hold(1.2);
    await shows("Getting ready");
  },
};

/** The stock badge: review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  view: { width: 1400, height: 720 },
  storage: { ...about("review"), "observatory.inspector.main": JSON.stringify({ open: true, tab: "pr", width: 480 }) },
  async play({ shows, page, hold, click, say, look, offstage }) {
    const panel = { x: 920, y: 104, width: 480, height: 242 };
    say("~Stock badge.~ Two comments, one *failed check*.");
    look(panel);
    await hold(1.5);
    say("~Stock badge.~ Send *all three* to the agent.");
    const send = await button(page, /to the agent$/).first().boundingBox();
    look({ ...panel, y: send.y + send.height + 10 - panel.height }, { takes: 0.4 });
    await hold(1.6);
    await click(button(page, /to the agent$/).first(), { inset: 0.88, cut: true });
    await offstage(() => hold(5));
    say("~Stock badge.~ Fixed, passing, *approved*.");
    look(panel);
    await hold(1.3);
    await click(button(page, /^Merge$/).last(), { inset: 0.8, cut: true });
    await offstage(async () => {
      await hold(0.4);
      await click(inDialog(page, /^Merge$/));
      await hold(0.6);
      // It may offer to clean up the branch, by when it last read it. Not now.
      const later = inDialog(page, /^Cancel$/);
      if (await later.count()) await click(later);
      await hold(0.6);
    });
    say("~Stock badge.~ *Merged*.");
    look(panel);
    await hold(1.5);
    await shows("Merged");
    if (await page.getByText("Clean up stock-badge?").count()) throw new Error("it ends on a question");
  },
};

/** What it's called, and what it's for. */
export const end = { card: 2.8 };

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
export const FILM = ["decisions", "dispatch", "limit", "pictures", "phone", "review", "end"];
export const CLIPS = ["tools"];
