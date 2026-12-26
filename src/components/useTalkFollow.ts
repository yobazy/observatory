// How a talk with a lead follows its end (LeadTalk.tsx, LeadDesk.tsx): as
// things land, unless you've scrolled up to read, and with its motion
// (useTalkMotion.ts). A reply longer than the view is followed to its start.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { reducedMotion } from "../nebula/reducedMotion";
import { followTo } from "../nebula/talkMotion";
import { useTalkMotion } from "./useTalkMotion";

/** `count`: how many things have been said, for "New reply". `version`: what
 *  else changes the rows. `from`: where it opens. */
export function useTalkFollow(log: RefObject<HTMLElement | null>, { ready, count, version, from = "end" }: { ready: boolean; count: number; version: unknown[]; from?: "end" | "top" }) {
  const pinned = useRef(from === "end");
  // Where it opens is known once it's read.
  const opened = useRef(false);
  if (!opened.current) pinned.current = from === "end";
  if (ready) opened.current = true;
  const top = useRef(0);
  const landed = useRef<HTMLElement | null>(null);
  // Nothing moves under the pointer just after a pick, so a second click lands where the first did.
  const still = useRef(0);
  const [behind, setBehind] = useState(false);
  const [missed, setMissed] = useState(false);
  const toEnd = () => {
    const el = log.current;
    if (!el || !pinned.current) return;
    const r = landed.current;
    // Where it's laid out, glides under way aside.
    const start = r?.isConnected ? r.offsetTop + ((r.offsetParent as HTMLElement | null)?.offsetTop ?? 0) - 12 : null;
    const to = followTo({ end: el.scrollHeight - el.clientHeight, scroll: el.scrollTop, landed: start });
    if (Math.abs(el.scrollTop - to) >= 1) el.scrollTop = to;
    top.current = el.scrollTop;
  };
  const motion = useTalkMotion(log, {
    ready,
    version: [count, ...version],
    pin: (reply) => {
      if (reply) landed.current = reply;
      if (still.current <= performance.now()) toEnd();
    },
  });
  const settle = useRef(motion.settle);
  settle.current = motion.settle;
  const was = useRef(count);
  useLayoutEffect(() => {
    if (!pinned.current && ready && count > was.current && was.current) setMissed(true);
    was.current = count;
  }, [count, ready]);
  // And as the foot grows or the window shrinks.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const seen = new ResizeObserver(() => {
      const wait = still.current - performance.now();
      clearTimeout(t);
      if (wait > 0) t = setTimeout(() => settle.current(), wait);
      else settle.current();
    });
    seen.observe(el);
    return () => (seen.disconnect(), clearTimeout(t));
  }, [log]);
  return {
    behind,
    missed,
    stayPut: () => void (still.current = performance.now() + 600),
    /** You're sending what's in `box`: the talk follows it. */
    sending: (box: Element | null) => {
      motion.sendFrom(box);
      still.current = 0;
      landed.current = null;
      pinned.current = true;
    },
    toLatest: () => {
      const el = log.current;
      if (!el) return;
      pinned.current = true;
      landed.current = null;
      el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
    },
    onScroll: () => {
      const el = log.current;
      if (!el) return;
      const below = el.scrollHeight - el.scrollTop - el.clientHeight;
      // Only you scrolling up lets go of the end, not the log growing or narrowing.
      pinned.current = below < 40 || (pinned.current && el.scrollTop >= top.current);
      top.current = el.scrollTop;
      setBehind(below > 240);
      if (pinned.current) setMissed(false);
    },
  };
}
