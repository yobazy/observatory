// The threads a chat's replies name, on any machine, for the chips under
// them. Worked out as the machines' threads change, and handed on only when
// what's named does: every machine's every event would otherwise draw the
// whole chat again.
import { useCallback, useMemo, useRef } from "react";
import type { ChatItem } from "@shared/nebula/projectChat";
import { replyThreads, type ThreadMention } from "@shared/nebula/threadMentions";
import type { Entry } from "@shared/nebula/transcript";
import { same } from "@/lib/same";
import { machinesOf, type HostMachine } from "./fleet";
import { useApp, type AppState } from "./store";

export interface NamedOf {
  items: readonly ChatItem[];
  entries: Entry[] | undefined;
  hostId: string;
  agentId: string;
  projectId: string | null;
}

export type Named = ReadonlyMap<number, ThreadMention[]>;

/** By reply. Not those whose task card is already under it. */
export function namedThreads({ items, entries, hostId, agentId, projectId }: NamedOf, machines: HostMachine[]): Named {
  const carded = new Map<number, string[]>();
  for (const it of items) if (it.kind === "task" && it.task.n !== undefined && it.task.agentId) carded.set(it.task.n, [...(carded.get(it.task.n) ?? []), it.task.agentId]);
  const out = new Map<number, ThreadMention[]>();
  for (const it of items) {
    if (it.kind !== "pet") continue;
    const found = replyThreads(entries ?? [], it.n, machines, { here: hostId, skip: [agentId], projectId, shown: carded.get(it.n) });
    if (found.length) out.set(it.n, found);
  }
  return out;
}

/** `now`, or `was` when it names the same threads. */
export const keepNamed = (was: Named | null, now: Named): Named => (was && same([...was], [...now]) ? was : now);

export function useNamed(items: readonly ChatItem[], entries: Entry[] | undefined, hostId: string, agentId: string, projectId: string | null): Named {
  const of = useMemo(() => ({ items, entries, hostId, agentId, projectId }), [items, entries, hostId, agentId, projectId]);
  const last = useRef<{ of: NamedOf; machines: HostMachine[]; named: Named } | null>(null);
  return useApp(
    useCallback(
      (s: AppState) => {
        const machines = machinesOf(s);
        const was = last.current;
        if (was?.of === of && was.machines.length === machines.length && was.machines.every((m, i) => m === machines[i])) return was.named;
        const named = keepNamed(was?.named ?? null, namedThreads(of, machines));
        last.current = { of, machines, named };
        return named;
      },
      [of],
    ),
  );
}
