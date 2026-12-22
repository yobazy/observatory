// Whether reply `n`'s decisions are on screen whole in `log`: the strip over
// the box needn't say them again. It takes most of them gone to say no, so
// the strip's own height can't flip it back and forth.
import { useEffect, useState, type RefObject } from "react";

export function useInView(log: RefObject<HTMLElement | null>, n: number | null, key: unknown): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = n === null ? null : log.current?.querySelector(`[data-n="${n}"] .rd-needs`);
    if (!el) return setInView(false);
    const seen = new IntersectionObserver(([e]) => setInView((was) => (was ? e.intersectionRatio > 0.5 : e.intersectionRatio > 0.98)), { root: log.current, threshold: [0, 0.5, 0.98, 1] });
    seen.observe(el);
    return () => seen.disconnect();
  }, [log, n, key]);
  return inView;
}
