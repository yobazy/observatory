// The one "New" line in the Read view: above what came in since you last
// read the thread ("New since you were here", from readmark.ts), or above
// what came or kept growing while you looked away with it open ("New"). A
// reply still being written when you left counts from where it was. Typing
// in the reply box answers it, and it goes.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/new-rows/native-chat-new-rows-marker.ts
import { useEffect, useRef, useState, type RefObject } from "react";
import { leftAt, missedFrom, type LeftAt } from "../../nebula/readmark";
import type { Entry } from "../../nebula/transcript";

/** Whether you've looked away: the window hidden, or another app in front.
 *  Focus going into a frame inside the app isn't looking away. */
export function useAway() {
  const away = useRef(typeof document !== "undefined" && document.visibilityState === "hidden");
  const [, setAway] = useState(away.current);
  useEffect(() => {
    const set = (v: boolean) => {
      away.current = v;
      setAway(v);
    };
    const blur = () => document.activeElement?.tagName !== "IFRAME" && set(true);
    const focus = () => set(false);
    const vis = () => set(document.visibilityState === "hidden");
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  return away;
}

export interface NewMark {
  /** The first entry it's above (or the first shown after it). */
  n: number;
  label: string;
}

/** Where the New line goes, and its words; null when there isn't one.
 *  `unread` is the first entry new since you last read the thread. */
export function useNewRows(entries: Entry[] | undefined, unread: number | null, away: { current: boolean }, reader: RefObject<HTMLElement | null>) {
  const [mark, setMark] = useState<NewMark | null>(null);
  const opened = useRef(false);
  if (entries && !opened.current) {
    opened.current = true;
    if (unread !== null && !mark) setMark({ n: unread, label: "New since you were here" });
  }
  const left = useRef<LeftAt | null>(null);
  const latest = useRef(entries);
  latest.current = entries;
  const isAway = away.current;
  useEffect(() => {
    const now = latest.current ?? [];
    if (isAway) {
      // A line still standing keeps its place: you may be partway through it.
      if (!mark) left.current = leftAt(now);
      return;
    }
    const missed = missedFrom(now, left.current);
    left.current = null;
    if (missed !== null && !mark) setMark({ n: missed, label: "New" });
  }, [isAway]);

  // Typing in the reply box answers it; Find and other fields don't.
  useEffect(() => {
    const el = reader.current;
    if (!el || !mark) return;
    const typed = (e: Event) => (e.target as Element | null)?.closest?.(".rd-compose") && setMark(null);
    el.addEventListener("beforeinput", typed);
    return () => el.removeEventListener("beforeinput", typed);
  }, [mark]);
  return mark;
}
