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
    await hold(1.5);
    await stop();
    await hold(0.2);
    say("Three stop to ask you something");
    await stop("a7");
    await hold(0.25);
    await stop("menu");
    await hold(1.1);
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
