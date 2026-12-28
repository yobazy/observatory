// S105: the iPhone app's chats in bubbles of the project's colour, with
// times as dividers. The bubbles are drawn as React Native Web draws them,
// and their elements read without a renderer (the one hook, a table's, is stood in for).
import { describe, expect, it, vi } from "vitest";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";

vi.mock("@/components/CopyCode", () => ({ CopyCode: () => null }));
// @ts-expect-error: react-native-web has no types of its own; it stands in for react-native here.
vi.mock("react-native", async () => ({ ...(await import("react-native-web")), useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) }));

const { StyleSheet, Text } = await import("react-native");
const { YouBubble, ReplyBubble, TimeDivider, BUBBLE_RADIUS } = await import("@/components/Bubble");
const { BlockView } = await import("@/components/Markdown");
const { parseBlocks } = await import("@/lib/markdown");
const { MINE_PLAIN, hueIn, hslHex, mineTint, projectHue } = await import("@/lib/bubbles");
const { chatDividers, entryDividers } = await import("@/nebula/chatDividers");
const { mix } = await import("@/lib/colors");
const { C } = await import("@/theme");

type Host = { type: unknown; style: Record<string, unknown>; text: string };

/** The host elements (View, Text) an element draws, function components
 *  called through, each with its style flattened and its text. */
function hosts(node: ReactNode): Host[] {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<{ style?: unknown; children?: ReactNode }>;
  if (typeof el.type === "function" && !("$$typeof" in el.type) && !/^(View|Text)$/.test((el.type as { displayName?: string }).displayName ?? el.type.name)) {
    return hosts((el.type as (p: unknown) => ReactNode)(el.props));
  }
  const kids = el.props.children;
  const text = (Array.isArray(kids) ? kids : [kids]).filter((k) => typeof k === "string").join("");
  return [{ type: el.type, style: (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>, text }, ...hosts(kids)];
}

const bubbleOf = (el: ReactElement) => hosts(el).find((h) => h.style.borderRadius === BUBBLE_RADIUS)!;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Fixed times: now is Monday 14 Dec 2026, 9:00 AM local.
const now = new Date(2026, 11, 14, 9, 0).getTime();
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
const twoDaysBack = sec(new Date(2026, 11, 12, 17, 54));
const dayBefore = sec(new Date(2026, 11, 13, 22, 28));
const fiveLater = dayBefore + 5 * 60;

describe("S105: a channel with a colour", () => {
  // storefront is coded teal on the Mac, not on pc.
  const groups = [
    {
      name: "storefront",
      locations: [
        { hostId: "pc", projectId: "p1", path: "/home/me/storefront" },
        { hostId: "mac", projectId: "m1", path: "/Users/me/storefront" },
      ],
    },
  ];
  const live = {
    pc: { world: { projects: { p1: { name: "storefront", repo_path: "/home/me/storefront" } } }, prefs: {} },
    mac: { world: { projects: { m1: { name: "storefront", repo_path: "/Users/me/storefront" } } }, prefs: { projectColors: { "/Users/me/storefront": "teal" } } },
  };

  it("your bubbles take its tint", () => {
    // A thread on pc takes the colour picked on the Mac.
    const hue = hueIn(groups, live, "pc", "p1");
    expect(hue).toBe(176);
    const tint = mineTint(hue);
    expect(tint).toBe(mix(hslHex(176, 0.8, 0.36), C.night, 0.32));
    expect(tint).not.toBe(MINE_PLAIN);
    // Teal, deep and dark: green and blue over red, and dark enough for ivory.
    const [r, g, b] = rgb(tint);
    expect(g).toBeGreaterThan(r + 15);
    expect(b).toBeGreaterThan(r + 15);
    expect(Math.max(r, g, b)).toBeLessThan(90);
    const bubble = bubbleOf(createElement(YouBubble, { text: "Ship it", tint }));
    expect(bubble.style.backgroundColor).toBe(tint);
    expect(hosts(createElement(YouBubble, { text: "Ship it", tint })).some((h) => h.text === "Ship it")).toBe(true);
  });

  it("a project with no colour takes its name's hue", () => {
    expect(projectHue("storefront", [{ repo: "/r" }])).toBe(hueIn([], { pc: { world: { projects: { p1: { name: "storefront", repo_path: "/r" } } } } }, "pc", "p1"));
    expect(mineTint(projectHue("storefront", [{ repo: "/r" }]))).not.toBe(MINE_PLAIN);
  });

  it("a divider shows before a message sent the day before", () => {
    // The thread's reader: you, a step, its reply 5 minutes on.
    const entries = [
      { n: 0, kind: "you" as const, text: "Start", at: twoDaysBack, steps: [] },
      { n: 1, kind: "you" as const, text: "Go on", at: dayBefore, steps: [] },
      { n: 2, kind: "steps" as const, text: "", at: dayBefore + 60, steps: [] },
      { n: 3, kind: "claude" as const, text: "Done", at: fiveLater, steps: [] },
    ];
    const marks = entryDividers(entries, now, "en-US", true);
    expect(marks.get(0)).toBe("Saturday 5:54 PM");
    expect(marks.get(1)).toBe("Yesterday 10:28 PM");
    expect(marks.has(2)).toBe(false);
    expect(marks.has(3)).toBe(false);
    // A lead's chat: event lines don't count.
    const items = [
      { kind: "me" as const, key: "a", text: "Go on", at: dayBefore },
      { kind: "event" as const, key: "b", text: "[observatory] started", at: dayBefore + 60 },
      { kind: "pet" as const, key: "c", n: 4, text: "On it", at: fiveLater },
    ];
    const chat = chatDividers(items, now, "en-US", true);
    expect([...chat]).toEqual([["a", "Yesterday 10:28 PM"]]);
    // Drawn small, centred and quiet.
    const line = hosts(createElement(TimeDivider, { label: "Yesterday 10:28 PM" }))[0];
    expect(line.text).toBe("Yesterday 10:28 PM");
    expect(line.style).toMatchObject({ alignSelf: "center", color: C.faint, fontSize: 12 });
  });

  it("replies sit in a raised neutral bubble, radius 20", () => {
    const bubble = bubbleOf(createElement(ReplyBubble, null, "Done"));
    expect(bubble.style).toMatchObject({ backgroundColor: C.bubble, borderRadius: 20, alignSelf: "flex-start" });
    const [r, g, b] = rgb(C.bubble);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(16);
  });
});

describe("S105: the assistant's Chat", () => {
  it("keeps its bubbles' current colour", () => {
    // The assistant's lead (and the top lead) has no project.
    expect(hueIn([], {}, "pc", null)).toBeNull();
    expect(mineTint(null)).toBe(MINE_PLAIN);
    // The colour your messages had in a lead's chat before S105.
    expect(MINE_PLAIN).toBe(mix(C.running, C.raised, 0.18));
    expect(bubbleOf(createElement(YouBubble, { text: "Morning" })).style.backgroundColor).toBe(MINE_PLAIN);
  });
});

describe("a message with photos, in a thread", () => {
  // The thread's screen hands bubbles its machine and how to draw pictures (mediaHost.ts).
  const Media = ({ text }: { text: string }) => createElement(Text, null, `pictures of: ${text}`);
  const media = { hostId: "pc", thread: "agent-1", Media };
  const path = "/tmp/observatory-uploads/agent-1/mj0abc-IMG_0001.jpg";

  it("says its words in the bubble, and shows its pictures under it rather than their paths", () => {
    const drawn = hosts(createElement(YouBubble, { text: `the header overlaps ${path}`, media }));
    expect(drawn.some((h) => h.text === "the header overlaps")).toBe(true);
    expect(drawn.some((h) => h.text === `pictures of: the header overlaps ${path}`)).toBe(true);
  });

  it("only pictures: no empty bubble, just them", () => {
    expect(hosts(createElement(YouBubble, { text: path, media })).some((h) => h.style.borderRadius === BUBBLE_RADIUS)).toBe(false);
  });

  it("outside a thread (a lead's chat), the text stays as it was", () => {
    expect(hosts(createElement(YouBubble, { text: `see ${path}` })).some((h) => h.text === `see ${path}`)).toBe(true);
  });
});

// A bubble is as wide as what's in it, so what's in it must say how wide and
// tall it is. Measured in the iOS simulator; these are the styles it hangs on.
describe("a reply's Markdown in its bubble", () => {
  const drawn = (md: string) => parseBlocks(md).flatMap((b) => hosts(createElement(BlockView, { b, needs: false })));

  it("a table or code is as tall as its lines, not grown to fill the bubble", () => {
    for (const md of ["| Video | Size |\n|---|---|\n| Recorded 2:52 | 21.4 MB |", "```sh\nls\n```"]) {
      expect(drawn(md)[0].style).toMatchObject({ flexGrow: 0, flexShrink: 0 });
    }
  });

  it("a list's words count toward the bubble's width, and wrap in it", () => {
    const words = drawn("- Hi there").filter((h) => h.type === Text)[1]; // after its bullet
    expect(words.style).toMatchObject({ flexGrow: 1, flexShrink: 1 });
    expect(words.style.flex).toBeUndefined();
    expect(words.style.flexBasis).toBeUndefined();
  });
});
