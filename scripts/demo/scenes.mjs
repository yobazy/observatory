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
    say("Observatory runs your coding agents together");
    look(1.3, 0, 330);
    await hold(1.9);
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
    await hold(1.4);
    await click(option(/Back off, then stop/), { inset: 0.3 });
    await hold(1.2);
    await click(pick("only open orders show"), { inset: 0.3 });
    await hold(0.7);
    await click(page.locator(".inbox-row").filter({ hasText: "Lighthouse Fixes" }));
    await hold(0.9);
    await click(pick("CI runs on it"), { inset: 0.3 });
    await hold(0.5);
    await click(page.locator(".inbox-rail-actions .btn-primary"));
    await hold(0.6);
    look(1.15, 0, 345, 1);
    say("Then they carry on");
    await click(page.locator("button").filter({ hasText: /^Done$/ }).first());
    await glide({ x: 1120, y: 470 }, 0.7);
    await hold(1);
  },
};

const about = (film, more = {}) => ({ ...story, "mock.film": film, ...more });

/** An agent shows before and after: enlarge one, flip, say what to change on it. */
export const pictures = {
  storage: about("pictures"),
  from: { x: 900, y: 560 },
  async play({ page, hold, glide, click, say, look, type }) {
    say("An agent shows you before and after");
    look(1.35, 700, 420);
    await hold(1.4);
    await click(page.locator(".rd-pics img").last(), { inset: 0.5 });
    say("Enlarge one, right where it is");
    look(1.12, 820, 330, 0.9);
    await hold(1.1);
    await page.keyboard.press("ArrowLeft");
    await hold(0.8);
    await page.keyboard.press("ArrowRight");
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
    look(1.75, 640, 330, 1.2);
    await hold(2.4);
  },
};

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  from: { x: 700, y: 500 },
  async play({ page, hold, glide, click, say, look }) {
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
    look(1.3, 640, 400);
    await hold(1.9);
    // Down to the last one, which isn't a task for an agent.
    await glide({ x: 620, y: 420 }, 0.4);
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(0, 14);
      await hold(1 / 60);
    }
    await hold(1.4);
    await click(page.locator("button").filter({ hasText: /^Dispatch$/ }).last());
    say("Dispatch, and the agents start");
    look(1.3, 700, 200);
    await hold(3.4);
  },
};

/** Review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  storage: { ...about("review"), "observatory.inspector.main": JSON.stringify({ open: false, tab: "pr" }) },
  from: { x: 700, y: 560 },
  async play({ page, hold, glide, click, say, look }) {
    say("Review comments and failed checks, beside the thread");
    await page.keyboard.press("Alt+Meta+i");
    await hold(0.4);
    look(1.5, 1280, 420);
    await hold(2.8);
    await click(page.locator("button").filter({ hasText: /to the agent$/ }).first());
    say("Send them all to the agent");
    look(1.12, 1280, 330, 1);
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
    await hold(4);
  },
};

/** The rest of it, quickly. */
export const tools = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ searchIndexAsked: true }) },
  from: { x: 900, y: 420 },
  async play({ page, hold, glide, click, say, look, type }) {
    say("Keep threads in tabs");
    look(1.2, 0, 250);
    await hold(0.5);
    await page.keyboard.down("Alt");
    await click(page.locator(".sidebar").getByText("Cart Sync Retries", { exact: true }).first());
    await hold(0.25);
    await click(page.locator(".sidebar").getByText("Invoice Webhooks", { exact: true }).first());
    await page.keyboard.up("Alt");
    await glide({ x: 760, y: 420 }, 0.5);
    await hold(1);
    say("Search what was said in any project");
    await page.keyboard.press("Meta+k");
    look(1.25, 640, 260, 0.8);
    await hold(0.3);
    await type("?cache", 4);
    await hold(1.5);
    await page.keyboard.press("Escape");
    say("Keep an eye on limits and estimated cost");
    await page.keyboard.press("Meta+u");
    look(1.4, 800, 200, 0.8);
    await hold(2.6);
  },
};

/** The same threads, in a phone's browser. */
export const phone = {
  phone: true,
  storage: { ...story, "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) },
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
export const end = { card: 3 };

/** The film, in order. */
export const FILM = ["decisions", "pictures", "dispatch", "review", "limit", "tools", "phone", "end"];
