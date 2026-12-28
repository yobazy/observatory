// A thread's row, held: its actions, in iOS's own menu (HoldMenu.tsx);
// elsewhere, and for VoiceOver's "Actions", in a sheet.
import { useMemo, useState, type ReactNode } from "react";
import type { Agent } from "@shared/nebula/types";
import { useApp } from "@/nebula/store";
import { threadActions } from "@/nebula/threadActions";
import { haptic } from "@/lib/haptics";
import { HoldArea, HoldItems } from "./HoldMenu";
import { Sheet } from "./Sheet";

interface Props {
  hostId: string;
  agent: Agent;
  /** Every thread of its piece of work, when the row stands for them all. */
  whole?: Agent[];
  /** The row, given what opens the sheet. */
  children(more: () => void): ReactNode;
}

export function ThreadHold({ hostId, agent, whole, children }: Props) {
  const [sheet, setSheet] = useState(false);
  const row = children(() => {
    haptic.press();
    setSheet(true);
  });
  return (
    <>
      <HoldArea items={() => <Items hostId={hostId} agent={agent} whole={whole} />}>{row}</HoldArea>
      {sheet ? <Held hostId={hostId} agent={agent} whole={whole} onGone={() => setSheet(false)} /> : null}
    </>
  );
}

function useActions({ hostId, agent, whole }: Omit<Props, "children">, native: boolean) {
  const machine = useApp((s) => s.hosts.find((h) => h.id === hostId)?.machine ?? s.hosts.find((h) => h.id === hostId)?.name);
  return useMemo(() => ({ machine, groups: threadActions(hostId, agent, { here: "list", whole, machine, native }).filter((g) => g.length) }), [hostId, agent, whole, machine, native]);
}

const Items = (props: Omit<Props, "children">) => <HoldItems groups={useActions(props, true).groups} />;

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
