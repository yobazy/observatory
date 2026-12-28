import { describe, expect, it } from "vitest";
import { EMPTY } from "@shared/hub/world";
import { tasksAcross, upNext } from "@shared/nebula/taskStates";
import { waitingFrom } from "@shared/nebula/waiting";
import { prefsOf } from "@/nebula/conns";
import { ideaHref, ideaMachinesOf, NO_TASKS, settleTasks, taskLine } from "@/nebula/taskView";
import { agent, project, worktree } from "./fixtures";

const scored = (id: string, effort: number, more: Record<string, unknown> = {}) => ({
  id,
  text: `Idea ${id}`,
  project: "/r/garden",
  createdAt: 1,
  rice: { impact: 1, confidence: 1, effort },
  ...more,
});

/** A machine as the phone holds it, its desktop's prefs as `read_desktop_prefs` sends them. */
const machine = (hostId: string, raw: Record<string, unknown> | null, agents = [agent("agent-1", "wg")]) => ({
  hostId,
  name: hostId,
  world: { ...EMPTY, loaded: true, projects: { g: project("g", "garden") }, worktrees: { wg: worktree("wg", "g") }, agents: Object.fromEntries(agents.map((a) => [a.id, a])) },
  prefs: prefsOf(raw),
});

describe("Up next on the phone", () => {
  it("shows the top five scored ideas from a machine's desktop prefs, and Start opens New task with the idea", () => {
    const pc = machine("pc", {
      ideas: [
        scored("a", 4),
        scored("b", 0.25),
        scored("c", 1),
        scored("d", 2),
        scored("e", 0.5),
        scored("f", 0.5, { project: null }),
        { id: "raw", text: "Not scored", project: null, createdAt: 1 },
        "junk",
      ],
      projectReach: { "/r/garden": 2 },
    });
    const next = upNext(ideaMachinesOf([pc, machine("mac", null)]), "2026-12-13");
    // Reach 2 from the project: effort 0.25 scores 8, 0.5 scores 4, 1 scores 2, 2 scores 1 and 4
    // scores 0.5 (the sixth, left out); the Unsorted one keeps Reach 1, so 2, after the tie it came after.
    expect(next.map((n) => [n.idea.id, n.score.score])).toEqual([
      ["b", 8],
      ["e", 4],
      ["c", 2],
      ["f", 2],
      ["d", 1],
    ]);
    expect(next).toHaveLength(5);
    expect(ideaHref(next[0])).toEqual({ pathname: "/new", params: { task: "Idea b", host: "pc", project: "g" } });
    const unsorted = next.find((n) => n.idea.id === "f")!;
    expect(ideaHref(unsorted)).toEqual({ pathname: "/new", params: { task: "Idea f", host: "pc" } });
  });

  it("has nothing from a machine whose desktop keeps no ideas", () => {
    expect(upNext(ideaMachinesOf([machine("pc", { taskPriorities: {} }), machine("mac", null)]), "2026-12-13")).toEqual([]);
  });
});

describe("a task's line", () => {
  const NOW = 1_000_000;
  const one = (a = agent("agent-1", "wg")) => {
    const m = machine("pc", null, [a]);
    return tasksAcross({ machines: [m], decisions: [], limited: new Set(a.id === "lim" ? ["pc/lim"] : []), now: NOW })[0];
  };

  it("says the live line while it works, else the last reply's first line, else what you asked", () => {
    const working = one(agent("w", "wg", { status: "running", recent_prompts: [{ text: "run the tests\nplease", at: 1 }] as never }));
    expect(taskLine(working, { now: NOW, live: { busy: "Running the tests…", took: "38s", line: "PASS src/a.test.ts" } })).toBe("Running the tests… · 38s — PASS src/a.test.ts");
    expect(taskLine(working, { now: NOW, reply: "**Started.** On it." })).toBe("Started. On it.");
    expect(taskLine(working, { now: NOW })).toBe("You: run the tests");
    expect(taskLine(one(agent("e", "wg", { status: "terminated" })), { now: NOW })).toBe("Ended");
    // Cut off: said first, before what it was doing.
    const cut = one(agent("c", "wg", { status: "disconnected", recent_prompts: [{ text: "sync the photos", at: 1 }] as never }));
    expect(cut.why).toBe("cut off");
    expect(taskLine(cut, { now: NOW, reply: "Synced 40 of 60." })).toBe("Lost connection · Synced 40 of 60.");
    expect(taskLine(cut, { now: NOW })).toBe("Lost connection · You: sync the photos");
  });

  it("says the question Decisions shows, and the usage limit's card", () => {
    const a = agent("ask", "wg", { status: "finished" });
    const w = waitingFrom(a, [
      { n: 1, kind: "you", text: "go" },
      { n: 2, kind: "claude", text: "**Picked.**\n\n**Needs you**\n1. **Ship it** today?  A yes · B no\n\n🟠 Keep open: waiting on you" },
    ]);
    const t = tasksAcross({ machines: [machine("pc", null, [a])], decisions: ["pc/ask"], now: NOW })[0];
    expect(t.why).toBe("decide");
    expect(taskLine(t, { now: NOW, waiting: w })).toBe("Ship it today?");

    // A yes/no card's question is its Needs you note, not what you asked.
    const yn = waitingFrom(a, [
      { n: 1, kind: "you", text: "blkwtr check" },
      { n: 2, kind: "claude", text: "**Three sites are behind.**\n\n**Needs you**\nStart the catch-up run? You'd sign in to each site.\n\n🟠 Keep open: waiting on your yes" },
    ]);
    expect(taskLine({ ...t, agent: { ...t.agent, recent_prompts: [{ text: "blkwtr check", at: 1 }] as never } }, { now: NOW, waiting: yn })).toBe(
      "Start the catch-up run? You'd sign in to each site.",
    );

    const limit = one(agent("lim", "wg", { status: "finished" }));
    expect(limit.why).toBe("limit");
    expect(taskLine(limit, { now: NOW, limit: { stopAt: 1, text: "limit", resetAt: NOW + 60_000, at: NOW + 120_000, state: "skipped", why: "off for this thread" } })).toBe("Won't auto-continue");
    expect(taskLine(limit, { now: NOW })).toBe("Stopped at a usage limit");
  });
});

describe("What a task's row is drawn again by", () => {
  const at = (now: number, name = "Seeds") =>
    tasksAcross({ machines: [machine("pc", null, [agent("agent-1", "wg", { name }), agent("agent-2", "wg")])], decisions: [], limited: new Set<string>(), hide: new Set(), now });

  it("keeps each task that says what it said, the same one in every list", () => {
    const was = settleTasks(NO_TASKS, at(1));
    expect(was.all).toHaveLength(2);
    expect(settleTasks(was, at(1))).toBe(was);
    const now = settleTasks(was, at(1, "Seed list"));
    const changed = now.all.filter((t) => !was.all.includes(t));
    expect(changed.map((t) => t.agent.id)).toEqual(["agent-1"]);
    // Home's Recent leaves out what Needs you lists by this.
    for (const t of Object.values(now.by).flat()) expect(now.all).toContain(t);
  });
});
