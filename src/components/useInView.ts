// Which of the replies `ns` have their decisions on screen whole in `log`: the
// strip over the box needn't say those again. It takes most of them gone to say no, so
// the strip's own height can't flip it back and forth.
import { useEffect, useState, type RefObject } from "react";

export function useInView(log: RefObject<HTMLElement | null>, ns: readonly number[], key: unknown): ReadonlySet<number> {
  const [inView, setInView] = useState<ReadonlySet<number>>(new Set());
  const all = ns.join();
  useEffect(() => {
    const at = new Map<Element, number>();
    for (const n of all ? all.split(",").map(Number) : []) {
      const el = log.current?.querySelector(`[data-n="${n}"] .rd-needs`);
      if (el) at.set(el, n);
    }
    setInView((was) => new Set([...was].filter((n) => [...at.values()].includes(n))));
    if (!at.size) return;
    const seen = new IntersectionObserver(
      (es) =>
        setInView((was) => {
          const next = new Set(was);
          for (const e of es) {
            const n = at.get(e.target)!;
            if (was.has(n) ? e.intersectionRatio > 0.5 : e.intersectionRatio > 0.98) next.add(n);
            else next.delete(n);
          }
          return next;
        }),
      { root: log.current, threshold: [0, 0.5, 0.98, 1] },
    );
    for (const el of at.keys()) seen.observe(el);
    return () => seen.disconnect();
  }, [log, all, key]);
  return inView;
}
