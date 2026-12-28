// What a thread's row does when it's swiped (rowSwipes.ts): only what loses
// nothing, never a thread at work or one waiting on you.
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ waits: false, stays: false, did: [] as string[] }));
vi.mock("@/nebula/decisions", () => ({ waitsOnYou: () => m.waits }));
vi.mock("@/nebula/threadActions", () => ({ archiveRow: (_: string, a: { id: string }) => (m.did.push(`archive ${a.id}`), !m.stays) }));
vi.mock("@/nebula/threadSettings", () => ({ markRead: (_: string, a: { id: string }) => m.did.push(`read ${a.id}`), unarchiveThread: (_: string, a: { id: string }) => m.did.push(`back ${a.id}`) }));

import { rowSwipes, swipeActions } from "@/nebula/rowSwipes";
import { agent } from "./fixtures";

const a = (over = {}) => ({ ...agent("a", "w1"), status: "finished" as const, unseen: false, archived: false, ...over });
const words = (s: ReturnType<typeof rowSwipes>) => [s.left?.label, s.right?.label];
beforeEach(() => Object.assign(m, { waits: false, stays: false, did: [] }));

it("puts away one at rest, and marks an unread one read", () => {
  expect(words(rowSwipes("mac", a()))).toEqual(["Archive", undefined]);
  expect(words(rowSwipes("mac", a({ unseen: true })))).toEqual(["Archive", "Mark read"]);
  expect(words(rowSwipes("mac", a({ archived: true })))).toEqual([undefined, "Unarchive"]);
});

it("leaves one at work, or waiting on you, alone", () => {
  for (const status of ["running", "fresh", "needs_feedback"] as const) expect(words(rowSwipes("mac", a({ status, unseen: true })))).toEqual([undefined, undefined]);
  m.waits = true;
  expect(words(rowSwipes("mac", a({ unseen: true })))).toEqual([undefined, undefined]);
});

it("reads every unread thread the row stands for, and says when one stays", () => {
  const review = { ...a({ unseen: true }), id: "r" };
  rowSwipes("mac", a({ unseen: true }), [a({ unseen: true }), review]).right!.run();
  expect(m.did).toEqual(["read a", "read r"]);
  m.stays = true;
  expect(rowSwipes("mac", a()).left!.run()).toBe(false);
});

it("offers VoiceOver the same", () => {
  const s = swipeActions(rowSwipes("mac", a({ unseen: true })))!;
  expect(s.accessibilityActions.map((x) => x.name)).toEqual(["Archive", "Mark read"]);
  s.onAccessibilityAction({ nativeEvent: { actionName: "Archive" } });
  expect(m.did).toEqual(["archive a"]);
  expect(swipeActions(rowSwipes("mac", a({ status: "running" })))).toBeNull();
});
