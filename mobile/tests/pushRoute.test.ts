import { describe, expect, it } from "vitest";
import { hostFor, intentOf, targetOf } from "@/push/route";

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

  it("the test buzz is about no thread", () => {
    expect(targetOf({ aps: { alert: { title: "Observatory on pc" } }, machine: "pc" })).toBeNull();
  });

  it("picks the host by machine name, else the current one", () => {
    const pc = { id: "1", name: "home pc", machine: "pc" };
    const mac = { id: "2", name: "mac" };
    expect(hostFor([pc, mac], "pc", mac)).toBe(pc);
    expect(hostFor([pc, mac], "MAC", pc)).toBe(mac);
    expect(hostFor([pc, mac], "laptop", mac)).toBe(mac);
    expect(hostFor([pc, mac], null, null)).toBe(pc);
  });

  it("a reply typed in the notification is sent; an empty one just opens", () => {
    const t = { thread: "a16", machine: "pc" };
    expect(intentOf("REPLY", "  yes, go ahead ", t)).toEqual({ kind: "reply", target: t, text: "yes, go ahead" });
    expect(intentOf("REPLY", "  ", t)).toEqual({ kind: "open", target: t });
    expect(intentOf("expo.modules.notifications.actions.DEFAULT", undefined, t)).toEqual({ kind: "open", target: t });
    expect(intentOf("OPEN", undefined, null)).toBeNull();
  });
});
