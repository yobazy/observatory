// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
//
// One morning, and one piece of work: five threads, three with a question. You
// say when a badge should appear; Claude runs out of usage, Codex carries on
// and knows what you said. The clips are tasks of their own. The app's window is small, so its text is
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
  storage: { ...about("decisions"), "observatory.sidebar.layout": JSON.stringify({ expanded: ["p0", "p1"] }) },
  async before({ page, stop, pass }) {
    for (const id of ["a4", "a7", "stock"]) {
      await stop(id);
      await pass(0.3);
    }
    await page.mouse.move(900, 750);
    await pass(1.5);
  },
  async play({ shows, page, hold, click, glide, say, look, mark, words, offstage, around }) {
    const named = (text) => page.locator(".sidebar").getByText(text, { exact: true }).first();
    const row = (text) => page.locator(".sidebar .agent-row, .sidebar [role=treeitem], .sidebar button").filter({ hasText: text }).first();
    const five = await around(["Search Synonyms", "Cart Sync Retries", "Low Stock Badge", "Invoice Webhooks", "Lighthouse Fixes"].map(named), { top: 14, bottom: 34 });
    const threads = { ...five, x: 46, width: 314 };
    const three = ["Low Stock Badge", "Invoice Webhooks", "Lighthouse Fixes"].map(row);
    say("Five coding agents. *Three* need you.");
    look(threads, { beside: true });
    await hold(0.4);
    await mark(three, { lasts: 1.7, gap: 0.1, dim: true });
    await hold(1.7);
    await offstage(async () => {
      await page.locator('.app-rail button[aria-label^="Decisions"]').click();
      await hold(1);
    });
    const list = await page.locator(".inbox-row").first().boundingBox();
    say("Answer all three at once.");
    look({ x: list.x - 10, y: 38, width: list.width + 20, height: 161 }, { own: true });
    await hold(0.5);
    await click(button(page, /^Pick recommended/).first(), { inset: 0.93 });
    await hold(0.25);
    await mark([await words("7 or fewer")], { lasts: 1.3, tone: "words" });
    await hold(1);
    await click(page.locator(".inbox-rail-actions .btn-primary"), { inset: 0.9, takes: 0.25, cut: true });
    await offstage(() => hold(0.4));
    // The dialog says it.
    say("");
    look(await inside(page), { own: true });
    await hold(0.5);
    await mark([await words("7 or fewer")], { lasts: 1.1, tone: "words" });
    await hold(1.7);
    await click(inDialog(page, /^Send 3 answers/), { inset: 0.88, cut: true });
    await offstage(async () => {
      await glide({ x: 900, y: 750 });
      await hold(1.4);
    });
    say("All five working.");
    look(threads, { beside: true });
    await mark(three, { lasts: 1, gap: 0.1, after: 0.1, tone: "done" });
    await hold(1.4);
    await mark([row("Low Stock Badge")], { lasts: 0.6, dim: true });
    await hold(0.6);
    await shows("No thread is waiting");
  },
};

const TODO = "- storefront: order summary beside checkout\n- storefront: badge when nearly sold out\n- admin-dashboard: faster orders menu\n- book the dentist";

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  home: true,
  view: { width: 1040, height: 612 },
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  async play({ shows, page, hold, click, say, look, mark, offstage }) {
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
      // Each has its project; nothing to change.
      await click(button(page, /^Dispatch$/).last());
      await page.mouse.move(700, 20);
      await hold(2.4);
    });
    say("*Three* for the agents. One for you.");
    const row = (text) => page.getByText(text, { exact: true }).filter({ visible: true }).last();
    const names = await Promise.all(["Checkout Layout", "Low Stock Badge", "Orders Menu Speed", "book the dentist"].map((t) => row(t).boundingBox()));
    const wide = (b, height) => ({ boundingBox: async () => ({ x: PANE + 14, y: b.y - 10, width: 652, height }) });
    look({ x: PANE, y: names[0].y - 46, width: 680, height: names[3].y - names[0].y + 84 }, { own: true });
    await hold(0.4);
    await mark(names.slice(0, 3).map((b) => wide(b, 78)), { lasts: 1, gap: 0.08 });
    await hold(1);
    await mark([wide(names[3], 36)], { lasts: 1.2, tone: "done" });
    await hold(1.2);
    await shows("3 running");
  },
};

/** Claude is out of usage, so the thread goes on in Codex, which knows what you answered. */
export const limit = {
  solo: true,
  view: { width: 960, height: 420 },
  storage: about("limit"),
  async play({ shows, hold, click, glide, say, look, mark, words, offstage, page }) {
    const pane = { x: PANE, y: 0, width: 600, height: 300 };
    say("Claude Code hits its limit.");
    look(pane, { own: true });
    await hold(1.8);
    await click(button(page, /^Continue with/).first(), { from: { x: -90, y: 4 }, cut: true });
    await offstage(() => hold(0.4));
    say("Switch to Codex.");
    look(await inside(page), { own: true });
    await hold(1.4);
    await click(inDialog(page, /^Codex/), { inset: 0.8, from: { x: -60, y: 40 }, cut: true });
    await offstage(async () => {
      await glide({ x: 420, y: 12 });
      await hold(3.2);
    });
    say("No need to explain it again.");
    look(pane, { own: true });
    await hold(0.7);
    look({ x: PANE + 8, y: 36, width: 480, height: 240 }, { takes: 0.45, own: true });
    await hold(0.4);
    await mark([await words("7 or fewer")], { lasts: 2.1, tone: "words" });
    await hold(2.1);
    await shows("the stock count at 7 or fewer");
  },
};

/** The same hand-over in one take of the whole window, for a camera to move
 *  over. Clicks land on the music's beat (0.6 s); `mark` notes where things are. */
export const handover = {
  solo: true,
  finer: -1,
  view: { width: 1120, height: 630 },
  storage: about("limit"),
  async play({ hold, click, look, mark, words, offstage, page, whole, shows }) {
    const spot = (tone, l) => mark([l], { lasts: 0, tone });
    look(whole);
    await spot("picked", await words("7 or fewer"));
    await spot("said", await words("You've hit your session limit"));
    await spot("bar", await words("Limit reached"));
    await spot("with", button(page, /^Continue with/).first());
    await hold(1.32);
    await click(button(page, /^Continue with/).first(), { from: { x: -150, y: -60 }, takes: 0.36 });
    await hold(0.4);
    await spot("dialog", dialog(page));
    await spot("codex", inDialog(page, /^Codex/));
    await hold(0.21);
    await click(inDialog(page, /^Codex/), { inset: 0.8, takes: 0.4 });
    await hold(0.55);
    await offstage(async () => {
      await page.mouse.move(700, 8);
      await hold(1.35);
    });
    await hold(1);
    await spot("reply", await words("I'll show the stock count at 7 or fewer."));
    await spot("again", await words("7 or fewer"));
    await hold(2.7);
    await shows("the stock count at 7 or fewer");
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
    const total = (b) => ({ x: b.x + b.width * 0.42, y: b.y + b.height * 0.4, width: b.width * 0.57, height: b.height * 0.46 });
    say("~Checkout.~ Point at what should *change*.");
    const both = await around(await page.locator(".rd-pics img").all(), { pad: 10, bottom: 34 });
    look(both, { own: true });
    await hold(1.3);
    look(total(await drawn(page.locator(".rd-pics img").last())), { takes: 0.55 });
    await hold(0.55);
    await offstage(async () => {
      await click(page.locator(".rd-pics img").last());
      await hold(0.9);
    });
    const big = await drawn(page.locator(".rd-big img, .rd-enlarged img").last());
    const pin = { x: big.x + big.width * 0.76, y: big.y + big.height * 0.8 };
    look(total(big));
    await hold(0.3);
    await click({ boundingBox: async () => ({ ...pin, width: 0, height: 0 }) }, { from: { x: 60, y: 30 } });
    look({ x: pin.x - 250, y: pin.y - 150, width: 560, height: 283 }, { takes: 0.45 });
    await hold(0.4);
    await type("Put the total on the button");
    await hold(0.85);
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

/** The orders menu, done: its question, answered in a phone's browser. */
export const phone = {
  phone: true,
  storage: about("phone", { "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) }),
  async before({ page, stop, pass }) {
    await stop("menu");
    await pass(1);
    await page.locator(".sidebar").getByText("Orders Menu Speed").first().click();
    await pass(2.5);
    // From its first line.
    await page.getByText("The orders menu opens in 40 ms now.").last().evaluate((el) => {
      let box = el.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 24;
    });
    await pass(0.5);
  },
  async play({ shows, page, hold, click, say }) {
    say("~Orders menu.~ Done. Answer from your *phone*.");
    await hold(1.6);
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
  async before({ page, pass }) {
    for (let i = 0; i < 20 && !(await page.getByText("Checks failing").count()); i++) await pass(0.5);
  },
  async play({ shows, page, hold, click, say, look, dip, words, offstage }) {
    const panel = { x: 920, y: 104, width: 480, height: 242 };
    dip();
    say("Two comments. One failed check.");
    look(panel);
    await hold(2.1);
    const send = await button(page, /to the agent$/).first().boundingBox();
    say("Send all three to Codex.");
    look({ ...panel, y: send.y + send.height + 10 - panel.height }, { takes: 0.4 });
    await hold(2.2);
    await click(button(page, /to the agent$/).first(), { inset: 0.88, cut: true });
    await offstage(() => hold(2.6));
    say("");
    look({ x: PANE + 14, y: 470, width: 480, height: 116 }, { own: true });
    await hold(1.4);
    await offstage(() => hold(3));
    dip();
    say("Checks pass. Review approved.");
    look(panel);
    await hold(1.7);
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
    say("Merged.");
    look(panel);
    await hold(1.5);
    await shows("Merged");
    if (await page.getByText("Clean up stock-badge?").count()) throw new Error("it ends on a question");
  },
};

/** What it's called, and what it's for. */
export const end = { card: 2.5 };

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
export const FILM = ["decisions", "limit", "end"];
export const CLIPS = ["dispatch", "pictures", "review", "phone", "tools"];
