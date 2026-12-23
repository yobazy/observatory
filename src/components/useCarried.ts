// Answers picked in the chat and not sent when its lead says something newer:
// the decision is still up, on its own card, so the picks go there with it.
import { useEffect } from "react";
import type { Back } from "../nebula/topTalk";
import type { Undecided } from "./reader/OpenDecisions";
import { NO_TAPS, type useDecisions } from "./reader/useDecisions";

export function useCarried(dec: ReturnType<typeof useDecisions>, earlier: readonly Undecided[], back: Back, setBack: (next: Back) => void) {
  const { tapped, setTapped, latest } = dec;
  useEffect(() => {
    if (tapped.entry < 0 || tapped.entry === latest) return;
    const asks = earlier.find((o) => o.entry === tapped.entry)?.asks ?? [];
    const kept = Object.fromEntries(Object.entries(tapped.picks).filter(([n, l]) => l && asks.some((a) => a.n === Number(n))));
    if (!Object.keys(kept).length) return;
    setBack({ ...back, [tapped.entry]: { ...kept, ...back[tapped.entry] } });
    setTapped(NO_TAPS);
  }, [tapped, latest, earlier]);
}
