// A turn that finishes while you watch folds its work behind "Worked for"
// without yanking the page: the work fades where it is, then its room
// closes (the .rd-leave fold in styles.css), and only then goes. A turn
// already finished when the thread opens just isn't drawn, and under Reduce
// motion the work goes at once.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/conversation/turns/use-native-chat-quiet-turn-leave.ts
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TurnWork } from "../../nebula/readerTurns";
import { workShown, type ReadOpens } from "../../nebula/readDetail";
import { dur, reducedMotion } from "../../nebula/reducedMotion";
import type { Entry } from "../../nebula/transcript";

const NONE: ReadonlySet<number> = new Set();

/** The entries of a turn folding away now, drawn a moment longer. `live`
 *  says the last turn is under way. */
export function useTurnLeave(
  entries: Entry[],
  live: boolean,
  work: Map<number, TurnWork>,
  turnOpen: Record<number, boolean>,
  unread: number | null,
  /** What the Read view's level opens: in Verbose, work never folds away. */
  opens: ReadOpens,
): ReadonlySet<number> {
  const [leaving, setLeaving] = useState(NONE);
  // The prompt of the turn last seen under way, until it ends.
  const watched = useRef<number | null>(null);
  // Before paint, so the frame the turn ends in still draws its work.
  useLayoutEffect(() => {
    const key = watched.current;
    const w = key === null ? undefined : work.get(key);
    // Its last reply can land after the thread says it stopped.
    if (key !== null && w?.ended) {
      watched.current = null;
      if (!reducedMotion() && turnOpen[key] === undefined && !workShown(w, unread, opens)) setLeaving((l) => new Set([...l, ...w.work]));
    }
    if (live) {
      for (let i = entries.length - 1; i >= 0; i--)
        if (entries[i].kind === "you") {
          watched.current = entries[i].n;
          break;
        }
    }
  }, [work, live]);
  // Once the last has faded and closed, they all go.
  useEffect(() => {
    if (!leaving.size) return;
    const t = window.setTimeout(() => setLeaving(NONE), dur("exit") + dur("layout") + 40);
    return () => window.clearTimeout(t);
  }, [leaving]);
  return leaving;
}
