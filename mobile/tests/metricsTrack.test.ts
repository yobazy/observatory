import { afterEach, describe, expect, it, vi } from "vitest";

// The card and comment modules' machine side, which needs React Native.
vi.mock("@/nebula/client", () => ({ conn: () => ({}) }));
vi.mock("@/nebula/leadOutbox", () => ({ sendToLead: async (_h: string, _a: unknown, _t: string, o?: { onSent?: () => void }) => (o?.onSent?.(), "sent") }));
import type { EntityId } from "@shared/nebula/types";
import { startTask, type StartDeps, type StartPlan } from "@/nebula/startTask";
import { listen } from "@/metrics/track";
import { pick, sendQuick } from "@/nebula/cardPicks";
import { addComment, sendComments } from "@/nebula/previewComments";
import { readCard } from "@shared/nebula/replycard";
import type { Agent } from "@shared/nebula/types";
import type { Deliver, OutItem } from "@/nebula/outbox";

/** A message the outbox delivered (S84: a quick answer is noted once it went). */
const went: Deliver = (_text, o) => {
  o?.onSent?.();
  return {} as OutItem;
};

/** What the phone's action modules noted for the metrics (S79). */
function noted(screen: string | null = null) {
  const out: unknown[] = [];
  listen({
    where: () => screen,
    track: (k, n, f, hostId) => out.push([k, n, f, hostId]),
    taskStarted: (key) => out.push(["started", key]),
    flush: async () => {},
  });
  return out;
}
afterEach(() => listen(null));

const deps = (failAt?: "CreateWorktree" | "CreateAgent"): StartDeps => ({
  whenReady: async () => {},
  newWorktree: async () => {
    if (failAt === "CreateWorktree") throw new Error("branch exists");
    return "w-new";
  },
  request: async (): Promise<EntityId | null> => {
    if (failAt === "CreateAgent") throw new Error("no such CLI");
    return { Agent: "a-new" };
  },
  namesIn: () => [],
  read: async <T,>(): Promise<T> => {
    throw new Error("no answer in 8 s");
  },
});

const plan: StartPlan = {
  hostId: "pc",
  hostName: "sandbox-pc",
  settings: {},
  branches: [],
  repo: "/pc/p1",
  what: () => ({ project: "p1", where: { branch: "fix-login", base: null }, run: { kind: "claude" }, prompt: "fix the login page" }),
};

describe("Start, as the metrics see it", () => {
  it("notes the worktree, the start and the thread to time, and nothing of the task", async () => {
    const out = noted();
    await startTask(plan, deps());
    expect(out).toEqual([
      ["action", "worktree.new", { ok: true }, "pc"],
      ["action", "task.start", { ok: true, kind: "claude" }, "pc"],
      ["started", "pc/a-new"],
    ]);
  });

  it("notes the step a failed start stopped at, and a worktree made on the way", async () => {
    const out = noted();
    await startTask(plan, deps("CreateWorktree")).catch(() => {});
    await startTask(plan, deps("CreateAgent")).catch(() => {});
    expect(out).toEqual([
      ["action", "worktree.new", { ok: false }, "pc"],
      ["action", "task.start", { ok: false, step: "worktree", kind: "claude" }, "pc"],
      ["action", "worktree.new", { ok: true }, "pc"],
      ["action", "task.start", { ok: false, step: "agent", kind: "claude" }, "pc"],
    ]);
  });

  it("a start stopped reading Settings › Agents notes that step, and no agent: none was picked yet", async () => {
    const out = noted();
    await startTask({ ...plan, settings: null }, deps()).catch(() => {});
    expect(out).toEqual([["action", "task.start", { ok: false, step: "settings" }, "pc"]]);
  });

  it("does nothing when nothing listens", async () => {
    await expect(startTask(plan, deps())).resolves.toEqual({ thread: "a-new", name: "agent-1", worktree: "w-new", run: "claude" });
  });
});

describe("cards and comments, as the metrics see them", () => {
  const agent = { id: "agent-2", name: "agent-2" } as Agent;
  const card = readCard("Shall I?");

  it("a tap, and a quick answer from Home or from the thread, each say where", async () => {
    const home = noted("home");
    pick("pc/agent-2", 4, 1, "B");
    sendQuick("pc", agent, { n: 4, card }, "Go ahead", went);
    expect(home).toEqual([
      ["action", "card.option", { from: "home" }, "pc"],
      ["action", "home.quick", { ok: true, from: "home" }, "pc"],
    ]);
    const thread = noted("thread");
    sendQuick("pc", agent, { n: 4, card }, "Yes", went);
    expect(thread).toEqual([["action", "card.quick", { ok: true, from: "thread" }, "pc"]]);
  });

  it("a pinned comment and a sent batch say the file's kind and how many, never its name or words", async () => {
    const out = noted("preview");
    addComment("pc", "/repo/mock/home.html", { selector: "h1", tag: "h1", text: "Welcome" }, "make it bigger");
    await sendComments("pc", "/repo/mock/home.html", "page", agent);
    expect(out).toEqual([
      ["action", "comment.pin", { kind: "html" }, "pc"],
      ["action", "comment.send", { ok: true, c: 1, kind: "html", via: "sent" }, "pc"],
    ]);
  });
});
