// What's held opens its menu: iOS's own there, which lifts the row and is
// dragged through without letting go. The menu is made as the finger lands,
// before iOS calls it a hold, so a list draws none of them. Elsewhere the
// row's own long press or ⋯ opens a sheet.
import { useState, type ComponentProps, type ReactNode } from "react";
import { View } from "react-native";
import { NativeLinkPreview, NativeLinkPreviewAction } from "expo-router/build/link/preview/native";
import { NATIVE_HOLD } from "@/lib/hold";
import { C } from "@/theme";
import type { SheetAction } from "./Sheet";

/** Nothing opens on the way in: the menu is all there is. */
const NOWHERE = undefined;
/** It takes no room of its own: the row lies where it would without it. */
const CONTENTS = { display: "contents" } as const;

/** `items`: what draws the menu, only while a finger is on it. */
export function HoldArea({ items, back = C.panel, children }: { items(): ReactNode; /** What's behind the row as it lifts. */ back?: string; children: ReactNode }) {
  const [near, setNear] = useState(false);
  if (!NATIVE_HOLD) return children;
  return (
    <NativeLinkPreview previewActivationPath={NOWHERE} style={CONTENTS} disableForceFlatten onPreviewDidClose={() => setNear(false)}>
      <View collapsable={false} style={{ backgroundColor: back }} onTouchStart={() => setNear(true)}>
        {children}
      </View>
      {near ? items() : null}
    </NativeLinkPreview>
  );
}

type Icon = ComponentProps<typeof NativeLinkPreviewAction>["icon"];

export function HoldItems({ groups }: { groups: SheetAction[][] }) {
  return groups
    .filter((g) => g.length)
    .map((g, i) => (
      <NativeLinkPreviewAction key={i} identifier={`group-${i}`} title="" displayInline onSelected={() => {}}>
        {g.map((a) => (
          <NativeLinkPreviewAction key={a.label} identifier={a.label} title={a.label} icon={a.symbol as Icon} subtitle={a.note ?? a.detail} destructive={a.destructive} isOn={a.on} onSelected={a.onPress} />
        ))}
      </NativeLinkPreviewAction>
    ));
}
