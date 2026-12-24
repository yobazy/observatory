// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
const story = {
  "mock.scene": "story-film",
  "observatory.paneMode": "read",
  "observatory.sidebar.layout": JSON.stringify({ expanded: ["p1", "p2"] }),
};

/** Three threads stop with a question, and you answer them on one page. */
export const decisions = {
  storage: story,
  from: { x: 560, y: 470 },
  async play({ page, hold, glide, click, say, look, stop }) {
    const option = (text) => page.locator("button").filter({ hasText: text }).first();
    const pick = (text) => page.locator(".rd-pick").filter({ hasText: text }).first();
    say("Five agents are working");
    look(1.15, 0, 345);
    await hold(1.3);
    await stop();
    await hold(0.2);
    say("Three stop to ask you something");
    await stop("a7");
    await hold(0.25);
    await stop("menu");
    await hold(0.9);
    await click(page.locator('.app-rail button[aria-label^="Decisions"]'));
    look(1.38, 1280, 230, 0.9);
    say("Answer them all in one place");
    await hold(0.9);
    await click(option(/Back off, then stop/), { inset: 0.3 });
    await hold(0.6);
    await click(pick("only open orders show"), { inset: 0.3 });
    await hold(0.4);
    await click(page.locator(".inbox-row").filter({ hasText: "Lighthouse Fixes" }));
    look(1.38, 1280, 400, 0.8);
    await hold(0.35);
    await click(pick("CI runs on it"), { inset: 0.3 });
    await hold(0.1);
    await click(pick("a still shows first"), { inset: 0.3 });
    await hold(0.15);
    look(1.38, 1280, 230, 0.7);
    await click(page.locator(".inbox-rail-actions .btn-primary"));
    await hold(0.6);
    look(1.15, 0, 345, 1);
    say("Then they carry on");
    await click(page.locator("button").filter({ hasText: /^Done$/ }).first());
    await glide({ x: 1120, y: 470 }, 0.7);
    await hold(1.6);
  },
};

const about = (film, more = {}) => ({ ...story, "mock.film": film, ...more });

/** An agent shows two layouts: enlarge one, flip, say what to change on it. */
export const pictures = {
  storage: about("pictures"),
  from: { x: 900, y: 560 },
  async play({ page, hold, glide, click, say, look, type }) {
    say("An agent shows you two layouts");
    look(1.2, 760, 420);
    await hold(1.4);
    await click(page.locator(".rd-picks img").first(), { inset: 0.5 });
    say("Enlarge one, right where it is");
    look(1.12, 820, 330, 0.9);
    await hold(1.1);
    await page.keyboard.press("ArrowRight");
    await hold(0.8);
    await page.keyboard.press("ArrowLeft");
    await hold(0.5);
    say("Click a spot and say what to change");
    const big = await page.locator(".rd-big img, .rd-enlarged img").last().boundingBox();
    await click({ boundingBox: async () => ({ x: big.x + big.width * 0.79, y: big.y + big.height * 0.79, width: 0, height: 0 }) });
    await hold(0.25);
    await type("Put the total on the button");
    await hold(0.25);
    await page.keyboard.press("Enter");
    await hold(0.5);
    await click(page.locator("button").filter({ hasText: /^Send 1 comment/ }).first());
    await hold(0.7);
    await page.keyboard.press("Escape");
    look(1.15, 760, 420, 0.9);
    await hold(0.3);
    await click(page.locator("button").filter({ hasText: /Jump to latest/ }).first());
    await hold(1.6);
    say("It comes back changed");
    await hold(0.5);
    await click(page.locator('.rd-scroll img[src*="Pay%20"]').last());
    look(1.3, 860, 330, 0.9);
    await hold(2.2);
  },
};

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  from: { x: 700, y: 500 },
  async play({ page, hold, click, say, look }) {
    say("Paste your to-do list");
    await page.keyboard.press("Shift+Meta+n");
    look(1.3, 640, 250);
    await hold(0.9);
    await page.keyboard.insertText("cart badge on storefront shows the wrong count\nfix the pricing link on the marketing site\nadd dark mode to the admin dashboard\nbook the dentist");
    await hold(1.1);
    await page.keyboard.press("Meta+Enter");
    await hold(0.5);
    await click(page.locator("button").filter({ hasText: /^Route 4 items/ }).first());
    say("Each item finds its project");
    look(1.15, 640, 360);
    await hold(2.3);
    await click(page.locator("button").filter({ hasText: /^Dispatch$/ }).last());
    say("Check the plan, and they start");
    look(1.1, 640, 330);
    await hold(4.2);
  },
};

/** Review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  storage: about("review"),
  from: { x: 700, y: 560 },
  async play({ page, hold, glide, click, say, look }) {
    say("Review comments and failed checks, beside the thread");
    await page.keyboard.press("Alt+Meta+i");
    await hold(0.5);
    await click(page.locator(".insp-tabs [role=tab]").filter({ hasText: /^PR/ }));
    look(1.3, 1280, 420);
    await hold(2);
    await click(page.locator("button").filter({ hasText: /to the agent$/ }).first());
    say("Send them all to the agent");
    look(1, 640, 360, 1);
    await hold(3.4);
    say("Checks pass, so merge");
    look(1.2, 1280, 250);
    await hold(1.2);
    await click(page.locator("button").filter({ hasText: /^Merge$/ }).last());
    look(1.1, 640, 300, 0.7);
    await hold(0.5);
    await click(page.locator("[role=dialog] button, .dialog button").filter({ hasText: /^Merge$/ }).last());
    await hold(2);
  },
};

/** Out of usage: the thread goes on in another agent. */
export const limit = {
  storage: about("limit"),
  from: { x: 700, y: 400 },
  async play({ page, hold, click, say, look }) {
    say("Claude hits its limit");
    look(1.25, 800, 520);
    await hold(1.3);
    await click(page.locator("button").filter({ hasText: /^Continue with/ }).first());
    say("Carry on in Codex");
    look(1.15, 640, 300, 0.8);
    await hold(0.7);
    await click(page.locator("[role=dialog] button").filter({ hasText: /^Codex/ }).first());
    await hold(3);
  },
};

/** The rest of it, quickly. */
export const tools = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ searchIndexAsked: true }) },
  from: { x: 900, y: 420 },
  async play({ page, hold, say, look, type }) {
    say("Watch them side by side");
    await page.keyboard.press("Meta+g");
    look(1.08, 760, 340);
    await hold(2.3);
    await page.keyboard.press("Meta+g");
    say("Search everything they've said");
    await page.keyboard.press("Meta+k");
    look(1.25, 640, 260, 0.8);
    await hold(0.3);
    await type("?synonym", 4);
    await hold(1.5);
    await page.keyboard.press("Escape");
    say("See what it all costs");
    await page.keyboard.press("Meta+u");
    look(1.08, 760, 330, 0.8);
    await hold(2.6);
  },
};

/** The same threads, in a phone's browser. */
export const phone = {
  phone: true,
  storage: story,
  from: { x: 300, y: 640 },
  async play({ page, hold, click, say, stop }) {
    say("Or answer from your phone");
    await stop("menu");
    await hold(1);
    await click(page.locator(".sidebar").getByText("Orders Command Menu").first());
    await hold(1.6);
    await click(page.locator(".rd-pick").filter({ hasText: "only open orders show" }).first(), { inset: 0.3 });
    await hold(0.4);
    await click(page.locator("button").filter({ hasText: /^Confirm/ }).first());
    await hold(2);
  },
};

/** What it's called, and where to get it. */
export const end = { card: 3.6 };

/** The film, in order. */
export const FILM = ["decisions", "pictures", "dispatch", "review", "limit", "tools", "phone", "end"];
