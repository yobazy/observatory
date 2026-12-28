// A header's tools as iOS takes them (tools.tsx): the same items while they
// look the same, so a menu held open isn't closed under the finger, and a
// press always runs what the tool does now.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios },
  Appearance: { getColorScheme: () => "dark", setColorScheme: () => {} },
  StyleSheet: { create: (s: unknown) => s },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap: () => {} } }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));
vi.mock("@/components/Sheet", () => ({ Sheet: () => null }));

import { useNativeTools, type Tool } from "@/components/tools";

type Item = { type: string; title?: string; label?: string; onPress?(): void; menu?: { items: { items: { title: string; subtitle?: string; onPress(): void }[] }[] } };
let items: Item[] = [];
let page: ReactTestRenderer | null = null;
const Screen = ({ tools }: { tools: Tool[] }) => ((items = useNativeTools(tools, "screen") as never), null);
const draw = (tools: Tool[]) => act(() => (page ? page.update(createElement(Screen, { tools })) : void (page = create(createElement(Screen, { tools })))));

it("keeps its items while they look the same, and runs the newest press", () => {
  const ran: string[] = [];
  const tools = (say: string, count = "3"): Tool[] => [
    { id: "go", symbol: "magnifyingglass", glyph: "search", label: "Go to", onPress: () => ran.push(say) },
    { id: "where", symbol: "folder", glyph: "folder", label: "Showing", menu: [[{ label: "garden", detail: count, onPress: () => ran.push(`menu ${say}`) }], []] },
  ];
  draw(tools("one"));
  const was = items;
  draw(tools("two"));
  expect(items).toBe(was);
  items[0].onPress!();
  // An empty group is left out; a count follows the name.
  expect(items[1].menu!.items).toHaveLength(1);
  expect(items[1].menu!.items[0].items[0].title).toBe("garden · 3");
  items[1].menu!.items[0].items[0].onPress();
  expect(ran).toEqual(["two", "menu two"]);
  draw(tools("two", "4"));
  expect(items).not.toBe(was);
});
