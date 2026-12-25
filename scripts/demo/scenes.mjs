// The film's scenes, played on the preview's story (src/nebula/mockStory.ts).
const story = {
  "mock.scene": "story-film",
  "observatory.paneMode": "read",
  "observatory.sidebar.layout": JSON.stringify({ expanded: ["p1", "p2"] }),
};

/** The main panel, edge to edge: at this zoom, looking right, no word of the
 *  sidebar is cut in half. */
const PANEL = 1.39;

/** Three threads stop with a question, and you answer them on one page. */
export const decisions = {
  storage: story,
  from: { x: 560, y: 470 },
  async play({ shows, page, hold, glide, click, say, look, stop }) {
    const option = (text) => page.locator("button").filter({ hasText: text }).first();
    const pick = (text) => page.locator(".rd-pick").filter({ hasText: text }).first();
    say("Five coding agents, one place to answer them");
    look(1.3, 0, 330);
    await hold(1.9);
    await stop();
    await hold(0.2);
    await stop("a7");
    await hold(0.2);
    await stop("menu");
    await hold(0.2);
    await click(page.locator('.app-rail button[aria-label^="Decisions"]'));
    say("Three have a question for you");
    look(PANEL, 1280, 230, 0.8);
    await hold(1.6);
    say("Answer them all in one place");
    await hold(0.3);
    await click(option(/Back off, then stop/), { inset: 0.3 });
    await hold(1.2);
    await click(pick("only open orders show"), { inset: 0.3 });
    await hold(0.7);
    await click(page.locator(".inbox-row").filter({ hasText: "Lighthouse Fixes" }));
    await hold(0.9);
    await click(pick("CI runs on it"), { inset: 0.3 });
    await hold(0.5);
    await click(page.locator(".inbox-rail-actions .btn-primary"));
    await hold(0.8);
    await click(page.locator("[role=dialog] button, .dialog button").filter({ hasText: /^Send 2 answers/ }).last(), { takes: 0.4 });
    await hold(0.5);
    // All three rows, back at work.
    look(1.85, 0, 380, 0.8);
    say("Then they carry on");
    await glide({ x: 240, y: 470 }, 0.5);
    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, 8);
      await hold(1 / 60);
    }
    await hold(1.4);
    await shows("No thread is waiting");
  },
};

const about = (film, more = {}) => ({ ...story, "mock.film": film, ...more });

/** An agent shows before and after: enlarge one, flip, say what to change on it. */
export const pictures = {
  // The zoom settles a frame sooner or later each time, so one browser shoots it all.
  solo: true,
  storage: about("pictures"),
  from: { x: 900, y: 560 },
  async play({ shows, page, hold, glide, click, say, look, type }) {
    say("An agent shows you before and after");
    look(PANEL, 1280, 200);
    await hold(1.4);
    await click(page.locator(".rd-pics img").last(), { inset: 0.5 });
    say("Enlarge one, right where it is");
    look(PANEL, 1280, 300, 0.9);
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
    // Still first: a button aimed at while it moves is somewhere else in the next take.
    await hold(0.8);
    await click(page.locator("button").filter({ hasText: /^Send 1 comment/ }).first(), { takes: 0.45 });
    await hold(0.8);
    await click(page.getByLabel("Shrink the picture"), { takes: 0.45 });
    await glide({ x: 820, y: 300 }, 0.3);
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(0, 40);
      await hold(1 / 60);
    }
    look(PANEL, 1280, 470, 0.9);
    await hold(1.4);
    say("It comes back changed");
    look(1.8, 820, 300, 1.2);
    await hold(2.4);
    await shows("The total is on the button now.");
  },
};

/** A pasted list, sorted into projects, checked, and started. */
export const dispatch = {
  home: true,
  storage: { ...story, "observatory.prefs": JSON.stringify({ dispatchCap: 9 }) },
  from: { x: 700, y: 300 },
  async play({ shows, page, hold, glide, click, say, look }) {
    say("Paste your to-do list");
    look(PANEL, 1280, 0);
    await hold(0.3);
    await click(page.getByText("New task", { exact: true }).filter({ visible: true }).first(), { takes: 0.5 });
    look(PANEL, 1280, 300, 0.8);
    await hold(0.7);
    await page.keyboard.insertText("- cart badge on storefront shows the wrong count\n- fix the pricing link on the marketing site\n- add dark mode to the admin dashboard\n- book the dentist");
    await hold(1.1);
    await click(page.locator("button").filter({ hasText: /^Open in Dispatch/ }).first());
    await hold(0.6);
    look(1.3, 640, 300);
    await click(page.locator("button").filter({ hasText: /^Route 4 items/ }).first(), { takes: 0.45 });
    say("Each item finds its project");
    look(1.3, 640, 343);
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
    look(PANEL, 1280, 200);
    // They wait their turn for a good two seconds first.
    await hold(5);
    await shows("3 running");
  },
};

/** Review comments and a failed check, sent to the agent, fixed, and merged. */
export const review = {
  storage: { ...about("review"), "observatory.inspector.main": JSON.stringify({ open: false, tab: "pr" }) },
  from: { x: 700, y: 560 },
  async play({ shows, page, hold, glide, click, say, look }) {
    say("Review comments and failed checks, beside the thread");
    await page.keyboard.press("Alt+Meta+i");
    await hold(0.4);
    look(PANEL, 1280, 461);
    await hold(2.8);
    await click(page.locator("button").filter({ hasText: /to the agent$/ }).first());
    say("Send them all to the agent");
    look(PANEL, 1280, 461, 1);
    await hold(3.4);
    say("Passing and approved, so merge");
    look(PANEL, 1280, 250);
    await hold(1.2);
    await click(page.locator("button").filter({ hasText: /^Merge$/ }).last());
    look(PANEL, 1280, 250, 0.7);
    await hold(0.5);
    await click(page.locator("[role=dialog] button, .dialog button").filter({ hasText: /^Merge$/ }).last());
    await hold(2);
    await shows("Merged");
    // The app may offer to clean up here, by when it last read the branch. Not left open.
    if (await page.getByText("Clean up stock-badge?").count()) throw new Error("it ends on a question");
  },
};

/** Out of usage: the thread goes on in another agent. */
export const limit = {
  solo: true,
  storage: about("limit"),
  from: { x: 700, y: 400 },
  async play({ shows, page, hold, click, say, look }) {
    say("Claude hits its limit");
    look(PANEL, 1280, 520);
    await hold(1.3);
    await click(page.locator("button").filter({ hasText: /^Continue with/ }).first());
    say("Carry on in Codex");
    look(1.7, 640, 200, 0.7);
    await hold(0.7);
    await click(page.locator("[role=dialog] button").filter({ hasText: /^Codex/ }).first());
    look(1.6, 820, 470, 0.9);
    await hold(3.8);
    await shows("Picking this up from the synonym filter");
  },
};

/** Threads in tabs, and a search across them. */
export const tools = {
  storage: { ...story, "observatory.prefs": JSON.stringify({ searchIndexAsked: true }) },
  from: { x: 900, y: 420 },
  async play({ shows, page, hold, glide, click, say, look, type }) {
    say("Keep threads in tabs");
    look(1, 640, 360);
    await hold(0.5);
    await page.keyboard.down("Alt");
    await click(page.locator(".sidebar").getByText("Cart Sync Retries", { exact: true }).first());
    await hold(0.25);
    await click(page.locator(".sidebar").getByText("Invoice Webhooks", { exact: true }).first());
    await page.keyboard.up("Alt");
    look(PANEL, 1280, 0, 0.8);
    await glide({ x: 760, y: 420 }, 0.5);
    await hold(1);
    say("Search what Claude and Codex have said");
    await page.keyboard.press("Meta+k");
    look(1.7, 640, 200, 0.7);
    await hold(0.3);
    await type("?cache", 4);
    await hold(2.4);
    await shows("2 matches");
  },
};

/** The same threads, in a phone's browser. */
export const phone = {
  phone: true,
  storage: about("phone", { "observatory.sidebar.layout": JSON.stringify({ expanded: ["p2"] }) }),
  from: { x: 200, y: 400 },
  async play({ shows, page, hold, click, say, stop }) {
    say("Or answer from your phone");
    await stop("menu");
    await hold(0.7);
    // A swipe down the list.
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(0, 10 * Math.sin((Math.PI * (i + 1)) / 25) * 1.6);
      await hold(1 / 60);
    }
    await hold(0.5);
    await click(page.locator(".sidebar").getByText("Orders Command Menu").first());
    await hold(1.6);
    await click(page.locator(".rd-pick").filter({ hasText: "it opens on the newest" }).first(), { inset: 0.3 });
    await hold(0.4);
    await click(page.locator("button").filter({ hasText: /^Confirm/ }).first());
    await hold(2);
    await shows("Getting ready");
  },
};

/** What it's called, and where to get it. */
export const end = { card: 3 };

/** The film, in order. */
export const FILM = ["decisions", "pictures", "dispatch", "review", "limit", "tools", "phone", "end"];
