// Where the Read view is scrolled: it stays at the bottom while new entries
// come in, unless you scrolled up, and then says something new is below. It
// opens where the new part starts, and keeps track of the turn you're
// reading for the rail.
import { useEffect, useLayoutEffect, useRef, useState, type UIEvent } from "react";
import { markRead } from "../../nebula/readmark";
import type { Entry } from "../../nebula/transcript";
import { onPhone, reducedMotion } from "../ReaderArrival";

export function useReaderScroll(agentId: string, entries: Entry[] | undefined, bubbles: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const lastN = useRef<number | null>(null);
  // A glide down to the latest is under way; resizes leave it be.
  const gliding = useRef(false);
  // Something arrived below while you were scrolled up.
  const [behind, setBehind] = useState(false);
  const seenAll = () => lastN.current !== null && markRead(agentId, lastN.current);

  const toBottom = (how: ScrollBehavior) => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setBehind(false);
    const smooth = how === "smooth" && !(bubbles && !onPhone()) && !reducedMotion();
    gliding.current = smooth;
    // WebKit has no scrollend; reaching the bottom ends the glide, or this.
    if (smooth) window.setTimeout(() => (gliding.current = false), 700);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  // Stay at the bottom while new entries come in, unless you scrolled up;
  // then say something new is below instead.
  useLayoutEffect(() => {
    const el = scroller.current;
    const n = entries?.length ? entries[entries.length - 1].n : null;
    const grew = lastN.current !== null && n !== null && n > lastN.current;
    const opening = lastN.current === null;
    lastN.current = n;
    if (!el) return;
    // Polls hand back the same list when nothing changed; only arrivals move you.
    // Opening on something new starts you where it starts, not at the end.
    const since = opening ? el.querySelector<HTMLElement>(".rd-since") : null;
    const at = since ? since.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 24 : 0;
    if (since && at + el.clientHeight < el.scrollHeight) {
      stick.current = false;
      el.scrollTop = at;
      lastTop.current = el.scrollTop;
      setBehind(true);
    } else if (stick.current && (grew || opening)) toBottom(opening ? "auto" : "smooth");
    else if (grew) setBehind(true);
    if (stick.current) seenAll();
  }, [entries]);

  // Pictures and folds change the height after the entries land; stay at
  // the bottom through that too.
  const shown = !!entries;
  useEffect(() => {
    const el = scroller.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    const watch = new ResizeObserver(() => {
      if (stick.current && !gliding.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(col);
    return () => watch.disconnect();
  }, [shown]);

  // The turn you're reading, lit on the rail: the last of your messages
  // above a third of the way down.
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const readingAt = useRef(0);
  const findActiveTurn = () => {
    cancelAnimationFrame(readingAt.current);
    readingAt.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const line = el.getBoundingClientRect().top + el.clientHeight / 3;
      let at: number | null = null;
      for (const you of el.querySelectorAll<HTMLElement>(".rd-you[data-n]")) {
        if (you.getBoundingClientRect().top > line) break;
        at = Number(you.dataset.n);
      }
      setActiveTurn(at);
    });
  };
  useEffect(() => () => cancelAnimationFrame(readingAt.current), []);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    findActiveTurn();
    // Only scrolling up lets go of the bottom, so a smooth glide down
    // to a new entry doesn't count as leaving it.
    const el = e.currentTarget;
    // Content shrinking (a fold closing, the working line going)
    // pulls scrollTop back too; that isn't you, unless it leaves
    // you away from the bottom.
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (el.scrollTop < lastTop.current - 2 && !near) stick.current = false;
    else if (near) {
      if (!stick.current) seenAll();
      stick.current = true;
      gliding.current = false;
      setBehind(false);
    }
    lastTop.current = el.scrollTop;
  };

  return { scroller, stick, lastTop, behind, toBottom, onScroll, activeTurn, findActiveTurn };
}
