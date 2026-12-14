import { describe, expect, it } from "vitest";
import { badgeCount, hostFor, intentOf, machineWith, screenOf, targetOf } from "@/push/route";
import { agent } from "./fixtures";

// The body apns.rs sends for a thread waiting on you.
const payload = {
  aps: { alert: { title: "agent-16 needs you", body: "Do you want to proceed?" }, badge: 2, "thread-id": "p1", category: "THREAD_NEEDS_YOU" },
  machine: "pc",
  thread: "a16",
  link: "/?thread=a16",
};

describe("a notification's tap", () => {
  it("goes to the thread it names, on the machine that sent it", () => {
    expect(targetOf(undefined, payload)).toEqual({ thread: "a16", machine: "pc" });
  });

  it("falls back to the link when there's no thread key", () => {
    expect(targetOf({ link: "/?thread=a%2F7", machine: "mac" })).toEqual({ thread: "a/7", machine: "mac" });
  });

  it("a check-in opens Tasks and the morning brief Chat; neither names a thread", () => {
    const checkIn = { aps: { alert: { title: "3 finished: blog, plantwise ×2" } }, machine: "pc", open: "tasks" };
    const brief = { aps: { alert: { title: "Morning: 1 waits on you" } }, machine: "pc", open: "chat" };
    expect(targetOf(undefined, checkIn)).toBeNull();
    expect(screenOf(undefined, checkIn)).toBe("tasks");
    expect(screenOf({ open: "chat" }, brief)).toBe("chat");
    expect(screenOf(payload)).toBeNull();
    expect(screenOf({ open: "settings" })).toBeNull();
  });

  it("the test buzz is about no thread", () => {
    expect(targetOf({ aps: { alert: { title: "Observatory on pc" } }, machine: "pc" })).toBeNull();
  });

  it("picks the host by machine name, else the only one paired; with two and no match, none", () => {
    const pc = { id: "1", name: "home pc", machine: "pc" };
    const mac = { id: "2", name: "mac" };
    expect(hostFor([pc, mac], "pc")).toBe(pc);
    expect(hostFor([pc, mac], "MAC")).toBe(mac);
    expect(hostFor([pc, mac], "home pc")).toBe(pc);
    expect(hostFor([pc, mac], "laptop")).toBeNull();
    expect(hostFor([pc, mac], null)).toBeNull();
    expect(hostFor([pc], "laptop")).toBe(pc);
  });

  it("an old thread link goes to the one machine with that thread, waits for one not in yet, and else nowhere", () => {
    const pc = { id: "1", name: "pc" };
    const mac = { id: "2", name: "mac" };
    const world = (...ids: string[]) => ({ world: { loaded: true, agents: Object.fromEntries(ids.map((id) => [id, agent(id, "w")])) } });
    expect(machineWith([pc, mac], { 1: world("agent-1"), 2: world("agent-7") }, "agent-7", null)).toBe(mac);
    expect(machineWith([pc, mac], { 1: world("agent-1"), 2: world("agent-1") }, "agent-1", "pc")).toBe(pc);
    // Both have an agent-1 and the link doesn't say: Home.
    expect(machineWith([pc, mac], { 1: world("agent-1"), 2: world("agent-1") }, "agent-1", null)).toBeNull();
    expect(machineWith([pc, mac], { 1: world("agent-1") }, "agent-7", null)).toBe("wait");
    expect(machineWith([pc, mac], { 1: world("agent-1"), 2: world() }, "agent-7", null)).toBeNull();
  });

  it("the badge is what needs you on every machine", () => {
    const w = (loaded: boolean, ...statuses: ("needs_feedback" | "running")[]) => ({
      world: { loaded, agents: Object.fromEntries(statuses.map((status, i) => [`agent-${i}`, agent(`agent-${i}`, "w", { status })])) },
    });
    const archived = { world: { loaded: true, agents: { a: agent("a", "w", { status: "needs_feedback", archived: true }) } } };
    expect(badgeCount({ pc: w(true, "needs_feedback", "running"), mac: w(true, "needs_feedback", "needs_feedback"), air: archived })).toBe(3);
    expect(badgeCount({ pc: w(true, "needs_feedback"), mac: w(false, "needs_feedback") })).toBe(1);
  });

  it("a reply typed in the notification is sent; an empty one just opens", () => {
    const t = { thread: "a16", machine: "pc" };
    expect(intentOf("REPLY", "  yes, go ahead ", t)).toEqual({ kind: "reply", target: t, text: "yes, go ahead" });
    expect(intentOf("REPLY", "  ", t)).toEqual({ kind: "open", target: t });
    expect(intentOf("expo.modules.notifications.actions.DEFAULT", undefined, t)).toEqual({ kind: "open", target: t });
    expect(intentOf("OPEN", undefined, null)).toBeNull();
  });
});
