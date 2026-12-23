// Answers that went, taken up again ("Change" on a decision in a lead's
// chat): their options are back until the new ones go, over a look elsewhere
// too, and Escape leaves them as they were.
import { useState } from "react";
import { keptPicks } from "../nebula/keptPicks";
import { quoteOf } from "../nebula/openDecisions";
import { readCard } from "../nebula/replycard";
import type { Open } from "../nebula/topTalk";

const kept = keptPicks<Open[]>("observatory.picks.changing", (x) => !x.length);

export function useChanging(thread: string, talk: readonly { n: number; kind: string; text: string; at: number }[]) {
  const [list, setList] = useState<readonly Open[]>(() => kept.get(thread) ?? []);
  const set = (next: Open[]) => (kept.set(thread, next), setList(next));
  const has = (entry: number, n: number) => list.some((o) => o.entry === entry && o.asks.some((a) => a.n === n));
  return {
    list,
    has,
    clear: () => list.length && set([]),
    put: (next: readonly Open[]) => set([...next]),
    /** Take decision `n` of reply `entry` up again, or leave it as it was. */
    toggle(entry: number, n: number) {
      const at = list.find((o) => o.entry === entry);
      const rest = list.filter((o) => o !== at);
      if (has(entry, n)) return set([...rest, ...(at!.asks.length > 1 ? [{ ...at!, asks: at!.asks.filter((a) => a.n !== n) }] : [])]);
      const e = talk.find((x) => x.n === entry);
      const ask = e && readCard(e.text).asks.find((a) => a.n === n);
      if (ask) set([...rest, { entry, quote: at?.quote ?? quoteOf([...talk], entry) ?? "", asks: [...(at?.asks ?? []), ask] }]);
    },
    /** `answers` to reply `entry`, but for the ones taken up again. */
    without: (entry: number, answers: Record<number, string>) => Object.fromEntries(Object.entries(answers).filter(([n]) => !has(entry, Number(n)))),
    /** `earlier`'s open decisions with these among them, a reply once. */
    withOpen(earlier: readonly Open[]): Open[] {
      const both = earlier.map((o) => ({ ...o, asks: [...o.asks, ...(list.find((x) => x.entry === o.entry)?.asks.filter((a) => !o.asks.some((b) => b.n === a.n)) ?? [])] }));
      return [...both, ...list.filter((o) => !earlier.some((x) => x.entry === o.entry))];
    },
  };
}
