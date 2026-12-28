// The buttons and menus in a header, said once: iOS draws them itself, as its
// own symbols, glass and pull-down menus (its header takes a description, not
// a view), and the web preview draws ours, a menu opening as a sheet.
import { useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Stack } from "expo-router";
import type { HeaderBarButtonItem } from "react-native-screens";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";
import { Glyph, type GlyphId } from "./icons";
import { Sheet, type SheetAction } from "./Sheet";

export interface Tool {
  id: string;
  /** iOS's symbol, and our own drawing of it. */
  symbol: string;
  glyph: GlyphId;
  /** What VoiceOver says. */
  label: string;
  /** Words in place of the symbol. */
  words?: string;
  badge?: number;
  /** The header's one creating action, in the accent's colour. */
  strong?: boolean;
  /** Something is set behind it, such as a filter. */
  on?: boolean;
  disabled?: boolean;
  onPress?(): void;
  menu?: SheetAction[][];
}

type Pressing = { readonly current: readonly Tool[] };
const symbol = (name: string) => ({ type: "sfSymbol" as const, name });

/** A tool as iOS's header wants it. What's pressed is looked up as it's
 *  pressed, so the header is only set again when it would look different. */
function item(t: Tool, at: number, now: Pressing, kind: "stack" | "screen") {
  // The router's header calls a title a label, and react-native-screens a title.
  const named = (words: string, note?: string) => (kind === "stack" ? { label: words, description: note } : { title: words, subtitle: note });
  const inline = kind === "stack" ? { inline: true } : { displayInline: true };
  const face = {
    ...(t.words ? named(t.words) : { ...(kind === "stack" ? { label: "" } : {}), icon: symbol(t.symbol) }),
    accessibilityLabel: t.label,
    disabled: t.disabled,
    tintColor: t.strong || t.on ? C.accent : C.text,
    ...(t.strong ? { variant: "prominent" as const, sharesBackground: false } : {}),
    ...(t.badge ? { badge: { value: String(t.badge), style: { backgroundColor: C.waiting, color: C.accentInk } } } : {}),
  };
  if (!t.menu)
    return {
      type: "button" as const,
      ...face,
      onPress: () => {
        haptic.tap();
        now.current[at]?.onPress?.();
      },
    };
  const items = t.menu
    .map((group, g) => ({
      type: "submenu" as const,
      ...named(""),
      ...inline,
      items: group.map((a, i) => ({
        type: "action" as const,
        // A count goes after the name: iOS has no place at a row's end for it.
        ...(/^\d+$/.test(a.detail ?? "") ? named(`${a.label} · ${a.detail}`) : named(a.label, a.note ?? a.detail)),
        ...(a.symbol ? { icon: symbol(a.symbol) } : {}),
        state: a.on ? ("on" as const) : ("off" as const),
        destructive: a.destructive,
        onPress: () => now.current[at]?.menu?.[g]?.[i]?.onPress(),
      })),
    }))
    .filter((g) => g.items.length);
  return { type: "menu" as const, ...face, menu: { items } };
}

/** What a header's tools look like: the same words, the same header. */
const look = (tools: readonly Tool[]) => JSON.stringify(tools);

/** iOS's items for them, the same ones for as long as they look the same (an
 *  open menu would close otherwise). */
export function useNativeTools(tools: readonly Tool[], kind: "stack" | "screen"): HeaderBarButtonItem[] {
  const now = useRef(tools);
  now.current = tools;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => tools.map((t, i) => item(t, i, now, kind)) as unknown as HeaderBarButtonItem[], [look(tools), kind]);
}

/** The tools of a screen on the stack, at its header's right. */
export function HeaderTools({ tools }: { tools: readonly Tool[] }) {
  const items = useNativeTools(tools, "stack");
  const options = useMemo(
    () => (Platform.OS === "ios" ? { unstable_headerRightItems: () => items as never } : null),
    [items],
  );
  return <Stack.Screen options={options ?? { headerRight: () => <ToolRow tools={tools} /> }} />;
}

/** The same, drawn here. */
export function ToolRow({ tools }: { tools: readonly Tool[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = tools.find((t) => t.id === open);
  return (
    <View style={styles.row}>
      {tools.map((t) => (
        <Pressable
          key={t.id}
          disabled={t.disabled}
          onPress={() => {
            haptic.tap();
            if (t.menu) setOpen(t.id);
            else t.onPress?.();
          }}
          hitSlop={4}
          style={({ pressed }) => [styles.btn, t.strong && styles.strong, (pressed || t.disabled) && { opacity: 0.6 }]}
          accessibilityRole="button"
          accessibilityLabel={t.label}
        >
          {t.words ? <Text style={[styles.words, t.on && { color: C.accent }]}>{t.words}</Text> : <Glyph id={t.glyph} color={t.strong ? C.accentInk : t.on ? C.accent : C.muted} size={18} bg={C.raised} />}
          {t.badge ? (
            <View style={styles.badge}>
              <Text style={styles.count}>{t.badge}</Text>
            </View>
          ) : null}
        </Pressable>
      ))}
      <Sheet open={!!shown?.menu} groups={shown?.menu ?? []} title={shown?.label} onClose={() => setOpen(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  btn: { minWidth: 36, height: 36, paddingHorizontal: 9, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  strong: { backgroundColor: C.accent },
  words: { color: C.text, fontSize: T.label, fontWeight: "600" },
  badge: { position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: C.waiting },
  count: { color: C.accentInk, fontSize: T.tiny, lineHeight: 13, fontWeight: "700" },
});
