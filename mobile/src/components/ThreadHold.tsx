// A thread's row, held: its actions. On the iPhone in iOS's own menu, which
// lifts the row and is dragged through without letting go; elsewhere, and for
// VoiceOver's "Actions", in a sheet. The menu is made as the finger lands,
// before iOS calls it a hold, so a list draws none of them.
import { useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { NativeLinkPreview, NativeLinkPreviewAction } from "expo-router/build/link/preview/native";
import type { Agent } from "@shared/nebula/types";
import { useApp } from "@/nebula/store";
import { threadActions } from "@/nebula/threadActions";
import { haptic } from "@/lib/haptics";
import { NATIVE_HOLD } from "@/lib/hold";
import { C } from "@/theme";
import { Sheet } from "./Sheet";

/** Nothing opens on the way in: the menu is all there is. */
const NOWHERE = undefined;
/** It takes no room of its own: the row lies where it would without it. */
const CONTENTS = { display: "contents" } as const;

interface Props {
  hostId: string;
  agent: Agent;
  /** Every thread of its piece of work, when the row stands for them all. */
  whole?: Agent[];
  /** The row, given what opens the sheet. */
  children(more: () => void): ReactNode;
}

export function ThreadHold({ hostId, agent, whole, children }: Props) {
  const [near, setNear] = useState(false);
  const [sheet, setSheet] = useState(false);
  const row = children(() => {
    haptic.press();
    setSheet(true);
  });
  return (
    <>
      {NATIVE_HOLD ? (
        <NativeLinkPreview previewActivationPath={NOWHERE} style={CONTENTS} disableForceFlatten onPreviewDidClose={() => setNear(false)}>
          <View collapsable={false} style={{ backgroundColor: C.panel }} onTouchStart={() => setNear(true)}>
            {row}
          </View>
          {near ? <Items hostId={hostId} agent={agent} whole={whole} /> : null}
        </NativeLinkPreview>
      ) : (
        row
      )}
      {sheet ? <Held hostId={hostId} agent={agent} whole={whole} onGone={() => setSheet(false)} /> : null}
    </>
  );
}

function useActions({ hostId, agent, whole }: Omit<Props, "children">, native: boolean) {
  const machine = useApp((s) => s.hosts.find((h) => h.id === hostId)?.machine ?? s.hosts.find((h) => h.id === hostId)?.name);
  return useMemo(() => ({ machine, groups: threadActions(hostId, agent, { here: "list", whole, machine, native }).filter((g) => g.length) }), [hostId, agent, whole, machine, native]);
}

function Items(props: Omit<Props, "children">) {
  const { groups } = useActions(props, true);
  return groups.map((g, i) => (
    <NativeLinkPreviewAction key={i} identifier={`group-${i}`} title="" displayInline onSelected={() => {}}>
      {g.map((a) => (
        <NativeLinkPreviewAction key={a.label} identifier={a.label} title={a.label} icon={a.symbol} subtitle={a.note} destructive={a.destructive} isOn={a.on} onSelected={a.onPress} />
      ))}
    </NativeLinkPreviewAction>
  ));
}

function Held({ onGone, ...props }: Omit<Props, "children"> & { onGone(): void }) {
  const [open, setOpen] = useState(true);
  const { machine, groups } = useActions(props, false);
  return (
    <Sheet
      open={open}
      title={`${props.agent.name} · ${machine}`}
      groups={groups}
      onClose={() => {
        setOpen(false);
        setTimeout(onGone, 400);
      }}
    />
  );
}
