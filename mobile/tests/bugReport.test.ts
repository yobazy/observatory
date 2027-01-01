import { afterEach, describe, expect, it } from "vitest";
import type { EntityId, Worktree } from "@shared/nebula/types";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import {
  bugBranch,
  bugBrief,
  bugDraft,
  bugTarget,
  closeBugReport,
  openBugReport,
  sendBugReport,
  ShotError,
  shotName,
  type BugDeps,
  type BugMeta,
} from "@/nebula/bugReport";

const at = new Date(2026, 11, 21, 14, 3, 7);
const meta: BugMeta = {
  screen: "thread",
  path: "/h/pc/thread/a-12",
  thread: "agent-3 on pc (a-12)",
  version: "0.1.0 (1)",
  running: "Update 3f2a91c0 from Dec 21, 13:50 · runtime 8a2506fb",
  platform: "ios 26.1",
  at,
};

const loc = (hostId: string, online = true): Location => ({ hostId, hostName: `${hostId}-name`, projectId: `p-${hostId}`, name: "observatory", path: `/repos/observatory`, online });
const group = (key: string, name: string, locations: Location[]): ProjectGroup => ({ key, name, detail: "", source: null, locations });

describe("the brief", () => {
  it("carries the comment, the picture's path and where it happened", () => {
    const brief = bugBrief({ comment: "  The send button jumps  ", meta, imagePath: "/tmp/observatory-uploads/abc-bug.jpg" });
    expect(brief).toContain("\nThe send button jumps\n");
    expect(brief).toContain("Screenshot: /tmp/observatory-uploads/abc-bug.jpg");
    expect(brief).toContain("Screen: thread (/h/pc/thread/a-12)");
    expect(brief).toContain("Thread on screen: agent-3 on pc (a-12)");
    expect(brief).toContain("App: 0.1.0 (1) · Update 3f2a91c0");
    expect(brief).toContain("Phone: ios 26.1");
    expect(brief).toContain("When: 2026-12-21 14:03:07 phone time");
    expect(brief).toContain(at.toISOString());
  });

  it("says so when there's no comment, and leaves out what isn't there", () => {
    const withShot = bugBrief({ comment: "", meta: { ...meta, thread: null, running: null }, imagePath: "/tmp/x.jpg" });
    expect(withShot).toContain("No comment: the screenshot shows it.");
    expect(withShot).not.toContain("Thread on screen");
    expect(withShot).toContain("App: 0.1.0 (1)\n");
    const bare = bugBrief({ comment: "", meta, imagePath: null });
    expect(bare).toContain("No comment.");
    expect(bare).not.toContain("Screenshot:");
  });

  it("names the branch and the picture from the comment and the time", () => {
    expect(bugBranch("The Send button jumps when I tap it twice")).toBe("bug-the-send-button-jumps");
    expect(bugBranch("  ")).toBe("bug-report");
    expect(bugBranch("😬!!")).toBe("bug-report");
    expect(shotName(at)).toBe("bug-20261221-140307.jpg");
  });
});

describe("where it goes", () => {
  const groups = [
    group("github:someone/nebula", "nebula", [loc("mac")]),
    group("github:bazil/observatory", "Observatory", [loc("mac", false), loc("pc"), loc("air")]),
  ];

  it("files in observatory on the last machine used when it's reached", () => {
    expect(bugTarget(groups, "air")?.hostId).toBe("air");
  });

  it("else on the first reached, never one that's out of reach", () => {
    expect(bugTarget(groups, "mac")?.hostId).toBe("pc");
    expect(bugTarget(groups, null)?.hostId).toBe("pc");
  });

  it("finds it by name without an origin, and is null without it", () => {
    expect(bugTarget([group("local:mac:p1", "observatory", [loc("mac")])], null)?.hostId).toBe("mac");
    expect(bugTarget([groups[0]], "mac")).toBeNull();
    expect(bugTarget([group("github:bazil/observatory", "observatory", [loc("mac", false)])], "mac")).toBeNull();
  });
});

/** A fake machine: what was asked of it, in order, and the step to fail. */
function machine(fail: { upload?: string; CreateAgent?: string } = {}) {
  const asked: unknown[] = [];
  const trees: Worktree[] = [{ id: "w-main", project_id: "p-pc", branch: "main", is_main: true, sort_order: 0 } as Worktree, { id: "w-old", project_id: "p-pc", branch: "bug-send-jumps", is_main: false, sort_order: 1 } as Worktree];
  const deps: BugDeps = {
    whenReady: async (hostId) => void asked.push(["on", hostId]),
    read: async <T,>(cmd: string): Promise<T> => {
      asked.push([cmd]);
      return (cmd === "read_settings" ? { default_agent: "claude", worktree_base_branch: "main" } : ["main"]) as T;
    },
    newWorktree: async (project, branch, base) => {
      asked.push(["CreateWorktree", { project, branch, base }]);
      return "w-bug";
    },
    request: async (variant, body): Promise<EntityId | null> => {
      asked.push([variant, body]);
      if (fail.CreateAgent) throw new Error(fail.CreateAgent);
      return { Agent: "a-bug" };
    },
    namesIn: () => [],
    upload: async (hostId, uri, name) => {
      asked.push(["upload", hostId, uri, name]);
      if (fail.upload) throw new Error(fail.upload);
      return `/tmp/observatory-uploads/k1-${name}`;
    },
    worktrees: () => trees,
  };
  return { asked, deps };
}

describe("sending", () => {
  const to = loc("pc");

  it("sends the picture up, then starts a thread on a new worktree with the brief", async () => {
    const { asked, deps } = machine();
    const filed = await sendBugReport({ comment: "Send jumps", shot: "file:///tmp/shot.jpg", meta }, to, deps);
    expect(filed).toEqual({ hostId: "pc", thread: "a-bug", name: "agent-1", imagePath: "/tmp/observatory-uploads/k1-bug-20261221-140307.jpg" });
    expect(asked.slice(0, 2)).toEqual([
      ["on", "pc"],
      ["upload", "pc", "file:///tmp/shot.jpg", "bug-20261221-140307.jpg"],
    ]);
    // A branch the project hasn't got, from the base Settings › Agents names.
    expect(asked).toContainEqual(["CreateWorktree", { project: "p-pc", branch: "bug-send-jumps-2", base: "main" }]);
    const agent = asked.find((a) => Array.isArray(a) && a[0] === "CreateAgent") as [string, Record<string, unknown>];
    expect(agent[1]).toMatchObject({ worktree: "w-bug", kind: "claude", auto_title: true });
    expect(agent[1].starting_prompt).toContain("Screenshot: /tmp/observatory-uploads/k1-bug-20261221-140307.jpg");
    expect(agent[1].starting_prompt).toContain("Send jumps");
  });

  it("starts a screenshot report with its selected model and effort", async () => {
    const { asked, deps } = machine();
    await sendBugReport({ comment: "", shot: "file:///shot.jpg", meta, run: { kind: "claude", picked: { model: "opus", effort: "high" } } }, to, deps);
    expect(asked).toContainEqual(["CreateAgent", expect.objectContaining({ kind: "claude", model: "opus", effort: "high" })]);
  });

  it("without a picture, uploads nothing", async () => {
    const { asked, deps } = machine();
    const filed = await sendBugReport({ comment: "", shot: null, meta }, to, deps);
    expect(filed.imagePath).toBeNull();
    expect(asked.some((a) => Array.isArray(a) && a[0] === "upload")).toBe(false);
    expect(asked).toContainEqual(["CreateWorktree", { project: "p-pc", branch: "bug-report", base: "main" }]);
  });

  it("starts nothing when the picture doesn't go up", async () => {
    const { asked, deps } = machine({ upload: "it's over 1 GB" });
    const sent = sendBugReport({ comment: "x", shot: "file:///tmp/shot.jpg", meta }, to, deps);
    await expect(sent).rejects.toBeInstanceOf(ShotError);
    await expect(sent).rejects.toThrow("Couldn't send the screenshot to pc-name: it's over 1 GB");
    expect(asked.some((a) => Array.isArray(a) && a[0] === "CreateWorktree")).toBe(false);
  });

  it("a retry after a failed start reuses the picture already sent", async () => {
    const { asked, deps } = machine();
    await sendBugReport({ comment: "x", shot: "file:///tmp/shot.jpg", meta }, to, deps, { imagePath: "/tmp/observatory-uploads/sent.jpg" });
    expect(asked.some((a) => Array.isArray(a) && a[0] === "upload")).toBe(false);
    const agent = asked.find((a) => Array.isArray(a) && a[0] === "CreateAgent") as [string, Record<string, unknown>];
    expect(agent[1].starting_prompt).toContain("Screenshot: /tmp/observatory-uploads/sent.jpg");
  });

  it("a retry starts in the worktree the failed one made, while it's there", async () => {
    const { asked, deps } = machine();
    await sendBugReport({ comment: "x", shot: null, meta }, to, deps, { worktree: "w-old" });
    expect(asked.some((a) => Array.isArray(a) && a[0] === "CreateWorktree")).toBe(false);
    expect(asked.find((a) => Array.isArray(a) && a[0] === "CreateAgent")).toMatchObject(["CreateAgent", { worktree: "w-old" }]);
    const gone = machine();
    await sendBugReport({ comment: "x", shot: null, meta }, to, gone.deps, { worktree: "w-gone" });
    expect(gone.asked.some((a) => Array.isArray(a) && a[0] === "CreateWorktree")).toBe(true);
  });

  it("says which step failed when the thread doesn't start", async () => {
    const { deps } = machine({ CreateAgent: "no harness" });
    await expect(sendBugReport({ comment: "x", shot: null, meta }, to, deps)).rejects.toThrow("Made the worktree bug-x, but couldn't start Claude: no harness");
  });
});

describe("the sheet", () => {
  afterEach(closeBugReport);

  it("opens once; a second screenshot doesn't replace what's being written", () => {
    expect(openBugReport({ shot: "file:///a.jpg", meta })).toBe(true);
    expect(openBugReport({ shot: "file:///b.jpg", meta })).toBe(false);
    expect(bugDraft()?.shot).toBe("file:///a.jpg");
    closeBugReport();
    expect(bugDraft()).toBeNull();
    expect(openBugReport({ shot: null, meta })).toBe(true);
  });
});
