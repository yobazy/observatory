import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY } from "@shared/hub/world";
import { tasksAcross } from "@shared/nebula/taskStates";
import { groupProjects, originKey } from "@shared/nebula/projectGroups";
import type { Agent } from "@shared/nebula/types";
import { goToLabel } from "@shared/nebula/goTo";
import { goToRows, goToSections, hopFrom, hopped, newRun, nextNeeding } from "@/nebula/goToView";
import { agent, project, worktree } from "./fixtures";

/** A machine as the phone holds it, with one project and its threads. */
const machine = (hostId: string, projects: [string, string][], agents: Agent[]) => ({
  hostId,
  name: hostId,
  online: true,
  world: {
    ...EMPTY,
    loaded: true,
    projects: Object.fromEntries(projects.map(([id, name]) => [id, project(id, name)])),
    worktrees: Object.fromEntries(projects.flatMap(([id]) => [[`w${id}`, worktree(`w${id}`, id)], [`b${id}`, worktree(`b${id}`, id, `${id}-fix`)]])),
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
  },
});

const waiting = { status: "needs_feedback" as const };
// Threads waiting on two machines, one new, two idle; the channels "nebula-desktop" on pc and "garden" on both.
const pc = machine("pc", [["n", "nebula-desktop"], ["g", "garden"]], [
  agent("ship", "bn", { ...waiting, name: "Ship the release", status_changed_at: 200 }),
  agent("login", "wg", { name: "Fix the login redirect", unseen: true, status_changed_at: 300 }),
  agent("tidy", "wn", { name: "Tidy the README", status_changed_at: 900 }),
]);
const mac = machine("mac", [["g", "garden"]], [
  agent("sync", "wg", { ...waiting, name: "Sync the config", status_changed_at: 100 }),
  agent("old", "bg", { name: "Old idea", status_changed_at: 50 }),
]);

/** garden's origin on both machines, so it's one channel. */
const origins = { [originKey("pc", "g")]: { url: null, slug: "me/garden" }, [originKey("mac", "g")]: { url: null, slug: "me/garden" } };

function fleet(decisions: string[] = []) {
  const machines = [pc, mac];
  const tasks = tasksAcross({ machines, decisions, now: 1_000 });
  return { tasks, rows: goToRows(tasks, groupProjects(machines, origins), machines.length) };
}
const show = (s: ReturnType<typeof goToSections>) => s.map((x) => [x.title, x.rows.map((r) => [r.name, goToLabel(r)])]);

describe("Go to in the iPhone app", () => {
  it("with no text, lists the threads waiting on two machines first, each with · its machine, then new, channels and recent", () => {
    const { rows } = fleet();
    expect(show(goToSections("", rows))).toEqual([
      [
        "Needs you",
        [
          ["Ship the release", "Needs you · pc"],
          ["Sync the config", "Needs you · mac"],
        ],
      ],
      ["New", [["Fix the login redirect", "New · pc"]]],
      [
        "Channels",
        [
          // garden is on both machines, so it names neither.
          ["nebula-desktop", "pc"],
          ["garden", ""],
        ],
      ],
      [
        "Recent",
        [
          ["Tidy the README", "pc"],
          ["Old idea", "mac"],
        ],
      ],
    ]);
  });

  it("finds a channel by a word inside its name, and threads by their project and branch", () => {
    const { rows } = fleet();
    expect(show(goToSections("desktop", rows))).toEqual([
      ["Channels", [["nebula-desktop", "pc"]]],
      [
        "Tasks and threads",
        [
          ["Ship the release", "Needs you · pc"],
          ["Tidy the README", "pc"],
        ],
      ],
    ]);
    expect(show(goToSections("g-fix", rows))).toEqual([["Tasks and threads", [["Old idea", "mac"]]]]);
  });

  it("says no machine when only one is paired", () => {
    const tasks = tasksAcross({ machines: [pc], decisions: [], now: 1_000 });
    const rows = goToRows(tasks, groupProjects([pc], {}), 1);
    expect(rows.map(goToLabel)).toEqual(["", "", "Needs you", "New", ""]);
  });

  it("leaves the assistant's channel out", () => {
    const helper = machine("pc", [["a", "Assistant"]], []);
    helper.world.projects.a = { ...helper.world.projects.a, repo_path: "/home/me/.local/share/observatory/assistant" };
    expect(goToRows([], groupProjects([helper], {}), 1)).toEqual([]);
  });
});

describe("Next needing you", () => {
  beforeEach(newRun);

  it("with two waiting threads, opens the other one and the count goes down", () => {
    const { tasks } = fleet();
    const onShip = nextNeeding(tasks, "pc/ship");
    expect([onShip.count, onShip.next?.key]).toEqual([1, "mac/sync"]);
    // Next: the thread left is passed for this run.
    hopFrom("pc/ship");
    const onSync = nextNeeding(tasks, "mac/sync");
    expect([onSync.count, onSync.next]).toEqual([0, null]);
    expect([...hopped()]).toEqual(["pc/ship"]);
  });

  it("goes round in Decisions' order from where you are, and a new run offers every one again", () => {
    const more = machine("pc", [["g", "garden"]], [
      agent("a", "wg", { ...waiting, status_changed_at: 30 }),
      agent("b", "wg", { ...waiting, status_changed_at: 20 }),
      agent("c", "wg", { ...waiting, status_changed_at: 10 }),
    ]);
    // Decisions lists c, then a; b waits on a prompt it doesn't list.
    const tasks = tasksAcross({ machines: [more], decisions: ["pc/c", "pc/a"], now: 1_000 });
    expect(nextNeeding(tasks, "pc/a")).toMatchObject({ count: 2, next: { key: "pc/b" } });
    hopFrom("pc/a");
    expect(nextNeeding(tasks, "pc/b")).toMatchObject({ count: 1, next: { key: "pc/c" } });
    newRun();
    expect(nextNeeding(tasks, "pc/b")).toMatchObject({ count: 2, next: { key: "pc/c" } });
    // From a thread that doesn't wait, the first in line.
    expect(nextNeeding(tasks, "pc/zzz")).toMatchObject({ count: 3, next: { key: "pc/c" } });
  });
});
