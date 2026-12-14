// A turn that finishes while you watch folds its work behind "Worked for"
// without yanking the page: the work fades where it is, then its room
// closes (the .rd-leave fold in styles.css), and only then goes. A turn
// already finished when the thread opens just isn't drawn, and under Reduce
// motion the work goes at once.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/conversation/turns/use-native-chat-quiet-turn-leave.ts
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { workShows, type TurnWork } from "../../nebula/readerTurns";
import { dur, reducedMotion } from "../../nebula/reducedMotion";

const NONE: ReadonlySet<number> = new Set();

/** The entries of turns folding away now, drawn a moment longer. */
export function useTurnLeave(work: Map<number, TurnWork>, turnOpen: Record<number, boolean>, unread: number | null): ReadonlySet<number> {
  const [leaving, setLeaving] = useState(NONE);
  // The turns last seen still under way.
  const live = useRef<Set<number> | null>(null);
  // Before paint, so the frame the turn ends in still draws its work.
  useLayoutEffect(() => {
    const was = live.current;
    live.current = new Set([...work.values()].filter((w) => !w.ended).map((w) => w.prompt));
    if (!was || reducedMotion()) return;
    const going = [...work.values()].filter((w) => was.has(w.prompt) && w.ended && turnOpen[w.prompt] === undefined && !workShows(w, unread));
    if (going.length) setLeaving((l) => new Set([...l, ...going.flatMap((w) => w.work)]));
  }, [work]);
  // Once the last has faded and closed, they all go.
  useEffect(() => {
    if (!leaving.size) return;
    const t = window.setTimeout(() => setLeaving(NONE), dur("exit") + dur("layout") + 40);
    return () => window.clearTimeout(t);
  }, [leaving]);
  return leaving;
}
