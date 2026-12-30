// Where the Read view is scrolled. It follows the end while entries come in
// and lets go only when you scroll up (follow.ts decides, from the scroll and
// from your input before it): a picture loading or a fold opening never
// counts. The app's own scrolls are marked with where they land, so their
// scroll events don't read as yours. It opens where the new part starts,
// else where you were reading the thread last time (readingPosition.ts),
// else at the end; and keeps the rail's turn lit as you read.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/viewport/scroll/use-native-chat-transcript-scroll.ts
// and native-chat-reader-scroll-input.ts beside it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type UIEvent, type WheelEvent } from "react";
import { entrySize, markRead } from "../../nebula/readmark";
import { placeLeft, setReadingAt, type Left, type ReadingAt } from "../../nebula/readingPosition";
import { REARM_PX, SCROLL_KEYS, fromEnd, geometryOf, gestureDirection, gestureLeavesEnd, modifiedScrollKey, nearEnd, nextFollowing, scrollMarks, showsJump, type Geometry, type Gesture } from "../../nebula/follow";
import type { Entry } from "../../nebula/transcript";
import { onPhone, reducedMotion } from "../ReaderArrival";

/** A restored place holds through late layout (pictures, code coloring)
 *  this long once it's drawn, unless you move first. */
const HOLD_MS = 1500;
/** This close to a reply's start is at it: what scrolling to it leaves above. */
const NEAR_START = 48;

/** Where the thread is scrolled: the row at the view's top, and whether it
 *  was following the end. */
export interface Spot {
  at: ReadingAt | null;
  end: boolean;
}

/** The rows a place is kept by: each entry's own element in the column. */
const rowsOf = (el: HTMLElement) => el.querySelectorAll<HTMLElement>(".rd-col > [data-n]");
/** How far down the thread an element belongs, in the scroller's pixels. Off
 *  its box on screen, which counts the column's text size (its zoom), less any
 *  glide it's still on: an opening reply starts a little out of place. */
const contentTop = (el: HTMLElement, row: HTMLElement) => {
  let top = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
  for (let at: HTMLElement | null = row; at && at !== el; at = at.parentElement) {
    const { transform } = getComputedStyle(at);
    if (transform === "none") continue;
    // A glide is in the element's own pixels: the zoom makes them the scroller's.
    top -= new DOMMatrixReadOnly(transform).m42 * (at.offsetWidth ? at.getBoundingClientRect().width / at.offsetWidth : 1);
  }
  return top;
};

/** The first row reaching below the view's top, and how far into it. The
 *  rows go down the page in order, so it halves its way there: a long
 *  thread is a few measures, not hundreds. */
function placeOf(el: HTMLElement): ReadingAt | null {
  const top = el.getBoundingClientRect().top;
  const rows = rowsOf(el);
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].getBoundingClientRect().bottom > top) hi = mid;
    else lo = mid + 1;
  }
  const row = rows[lo];
  return row ? { n: Number(row.dataset.n), offset: el.scrollTop - contentTop(el, row) } : null;
}

/** What's at the view's top, and how far down the thread: the row, or the
 *  part of it reaching there, so a picture further up a long reply counts as
 *  above. */
function topOf(el: HTMLElement): { part: HTMLElement; at: number } | null {
  const top = el.getBoundingClientRect().top;
  const at = placeOf(el);
  let part = at && el.querySelector<HTMLElement>(`.rd-col > [data-n="${at.n}"]`);
  if (!part) return null;
  while (part.getBoundingClientRect().top < top) {
    const next: Element | undefined = [...part.children].find((c) => c.getBoundingClientRect().bottom > top);
    if (!(next instanceof HTMLElement)) break;
    part = next;
  }
  return { part, at: contentTop(el, part) };
}

/** Whether the view is within half a screen of `at`. */
const near = (el: HTMLElement, at: ReadingAt) => {
  const row = el.querySelector<HTMLElement>(`.rd-col > [data-n="${at.n}"]`);
  return !!row && Math.abs(contentTop(el, row) + at.offset - el.scrollTop) < el.clientHeight / 2;
};

/** Nested scroll areas (a long code block, a picker) keep a gesture until
 *  they can't move any further its way. */
function reachesThread(target: EventTarget, thread: HTMLElement, way: number): boolean {
  if (!(target instanceof Element) || !thread.contains(target)) return false;
  for (let el: Element | null = target; el && el !== thread; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (s.overflowY !== "auto" && s.overflowY !== "scroll") continue;
    const canMove = way < 0 ? el.scrollTop > 0 : el.scrollTop < el.scrollHeight - el.clientHeight;
    if (canMove || s.overscrollBehaviorY === "contain" || s.overscrollBehaviorY === "none") return false;
  }
  return true;
}

export function useReaderScroll(o: {
  agentId: string;
  /** The thread, for its reading place. */
  thread: string;
  entries: Entry[] | undefined;
  bubbles: boolean;
  /** You've looked away (another app, the window hidden): nothing is read. */
  away: { current: boolean };
  /** Where to open instead of the end when nothing's new, read once. A
   *  search landing after it moves on from it, as any scroll of yours does. */
  place: ReadingAt | null;
}) {
  const { agentId, thread, entries, bubbles, away } = o;
  const scroller = useRef<HTMLDivElement>(null);
  /** Following the end. */
  const stick = useRef(true);
  const marks = useMemo(scrollMarks, []);
  const prev = useRef<Geometry | null>(null);
  const prevFromEnd = useRef(Number.POSITIVE_INFINITY);
  const lastN = useRef<number | null>(null);
  // A glide down to the latest is under way; pins leave it be.
  const gliding = useRef(false);
  // The scrollbar or a finger is down: any move up is leaving.
  const held = useRef(false);
  // A restored place, kept through late layout until you move.
  const hold = useRef<{ at: ReadingAt; until: number } | null>(null);
  // Where you're reading, kept as you scroll, for when the thread closes.
  const place = useRef<ReadingAt | null>(null);
  // What you were reading at the view's top.
  const reading = useRef<ReturnType<typeof topOf>>(null);
  // A jump took you here, or is on its way, and you haven't scrolled since.
  const jumped = useRef(false);
  const setJumped = (on: boolean) => {
    jumped.current = on;
    // The browser's own way of staying put, which doesn't stop a glide.
    if (scroller.current) scroller.current.style.overflowAnchor = on ? "auto" : "";
  };
  const [behind, setBehind] = useState(false);
  // The place a jump took you from, and whether you've scrolled by hand since.
  const [left, setLeft] = useState<Left | null>(null);
  const moved = useRef(false);
  const latest = useRef(entries);
  latest.current = entries;

  const seenAll = () => {
    const last = latest.current?.[latest.current.length - 1];
    if (last && !away.current) markRead(agentId, last.n, entrySize(last));
  };
  const sync = (g = scroller.current && geometryOf(scroller.current)) => g && setBehind(showsJump(stick.current, g));

  const keepReading = () => {
    reading.current = scroller.current && !stick.current ? topOf(scroller.current) : null;
  };
  /** The app's scroll: marked, so its event isn't read as yours. What's there
   *  now is what you're reading. */
  const setTop = (top: number) => {
    const el = scroller.current;
    if (!el) return;
    const was = el.scrollTop;
    el.scrollTop = top;
    if (el.scrollTop !== was) marks.mark(el.scrollTop);
    // Known now, not once its event comes: a scroll of yours before then
    // takes that event's place, and would be judged from before this one.
    prev.current = geometryOf(el);
    keepReading();
  };
  /** Something above what you're reading changed size (a picture loaded):
   *  scroll by as much, so it stays put. The browser's own way of doing this
   *  is off (.rd-scroll): the Mac's misses a change in the middle of a flick,
   *  and with both on they'd each do it. After a jump it's the browser's, as
   *  this would cut the glide there short. */
  const stayPut = () => {
    const el = scroller.current;
    const was = reading.current;
    if (el && was && !stick.current && !jumped.current && was.part.getClientRects().length) {
      const off = contentTop(el, was.part) - was.at;
      if (Math.abs(off) >= 1) setTop(el.scrollTop + off);
    }
    keepReading();
  };
  /** Keep to the end while following. */
  const pin = () => {
    const el = scroller.current;
    if (el && stick.current && !gliding.current) setTop(el.scrollHeight);
  };
  const leaveEnd = () => {
    const el = scroller.current;
    stick.current = false;
    gliding.current = false;
    hold.current = null;
    if (el) prevFromEnd.current = fromEnd(geometryOf(el));
    sync();
  };
  const follow = () => {
    stick.current = true;
    hold.current = null;
    setBehind(false);
  };
  /** A jump is taking you from where you're reading (or from `at`): it's kept
   *  for "Back to my place", unless you were at the end or are still there. */
  const leavePlace = (at?: ReadingAt | null) => {
    const el = scroller.current;
    setJumped(true);
    const last = latest.current?.[latest.current.length - 1]?.n;
    if (!el || last === undefined || (at && near(el, at))) return;
    // From the end there's nothing to keep, and moving about there wasn't
    // reading somewhere else: the place already kept stays.
    if (!at && stick.current) {
      moved.current = false;
      return;
    }
    const from = at ?? placeOf(el);
    if (from) setLeft((kept) => placeLeft(kept, from, last, moved.current));
    moved.current = false;
  };
  /** To the end, when that's more than half a screen off. */
  const leaveForEnd = () => {
    const el = scroller.current;
    if (el && fromEnd(geometryOf(el)) > el.clientHeight / 2) leavePlace();
  };
  const toBottom = (how: ScrollBehavior) => {
    const el = scroller.current;
    if (!el) return;
    leaveForEnd();
    follow();
    const smooth = how === "smooth" && !(bubbles && !onPhone()) && !reducedMotion();
    if (!smooth) return setTop(el.scrollHeight);
    gliding.current = true;
    // WebKit has no scrollend; reaching the bottom ends the glide, or this.
    window.setTimeout(() => (gliding.current = false), 700);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  /** The latest reply, when at the end its start would be off the top and you
   *  haven't reached it: where Jump to latest goes first, so it's read from
   *  its beginning. Null for one that fits, or that you're already in. */
  const latestStart = (): number | null => {
    const el = scroller.current;
    const rows = el && rowsOf(el);
    const row = rows?.[rows.length - 1];
    if (!el || !row?.matches(".rd-reply")) return null;
    const top = contentTop(el, row);
    return top < el.scrollHeight - el.clientHeight && el.scrollTop < top - NEAR_START ? Number(row.dataset.n) : null;
  };

  /** Back to `at`, by its row, or the first row after it. A reply still being
   *  drawn can be too short to reach it yet: that isn't the end, so nothing
   *  follows it, and the hold tries again as the reply grows. */
  const restore = (at: ReadingAt): boolean => {
    const el = scroller.current;
    if (!el) return false;
    const rows = [...rowsOf(el)];
    const row = rows.find((r) => Number(r.dataset.n) === at.n) ?? rows.find((r) => Number(r.dataset.n) > at.n);
    if (!row) return false;
    stick.current = false;
    const top = contentTop(el, row) + (Number(row.dataset.n) === at.n ? at.offset : 0);
    setTop(top);
    const g = geometryOf(el);
    const short = top - (g.scrollHeight - g.clientHeight) > REARM_PX;
    stick.current = !short && nearEnd(g, REARM_PX);
    prevFromEnd.current = fromEnd(g);
    return true;
  };

  // The hold is over. A reply that stayed too short for its place (it was cut
  // or folded since) leaves you at the end, so following takes up again.
  const holding = useRef(0);
  const drawing = useRef(0);
  const letGo = () => {
    const el = scroller.current;
    if (!el) return;
    if (!hold.current) return;
    // Rows that grew since the last frame haven't been heard yet.
    restore(hold.current.at);
    hold.current = null;
    if (!nearEnd(geometryOf(el), REARM_PX)) return;
    follow();
    seenAll();
  };
  const stopHolding = () => {
    cancelAnimationFrame(drawing.current);
    window.clearTimeout(holding.current);
  };
  useEffect(() => stopHolding, []);

  /** Back to `at`, held there while the rows settle. */
  const holdAt = (at: ReadingAt): boolean => {
    const el = scroller.current;
    if (!el || !restore(at)) return false;
    if (stick.current) return true;
    setJumped(false);
    const held = { at, until: Number.POSITIVE_INFINITY };
    hold.current = held;
    stopHolding();
    // From when it's drawn: on a busy machine that alone can take the whole
    // hold, and the rows would settle with nothing holding the place.
    drawing.current = requestAnimationFrame(() => {
      // The frame after the one that draws it.
      drawing.current = requestAnimationFrame(() => {
        held.until = performance.now() + HOLD_MS;
        holding.current = window.setTimeout(letGo, HOLD_MS);
      });
    });
    return true;
  };
  /** Where you are now, and going back there after the rows change (Find). */
  const spot = (): Spot => ({ at: scroller.current && placeOf(scroller.current), end: stick.current });
  const goBack = () => {
    if (left) goTo({ at: left, end: false });
    setLeft(null);
    scroller.current?.focus({ preventScroll: true });
  };
  const goTo = (to: Spot) => {
    if (to.end) {
      follow();
      pin();
    } else if (to.at) holdAt(to.at);
    sync();
  };

  // Opening, and entries coming in.
  useLayoutEffect(() => {
    const el = scroller.current;
    const n = entries?.length ? entries[entries.length - 1].n : null;
    const opening = lastN.current === null && n !== null;
    lastN.current = n;
    if (!el || n === null) return;
    if (opening) {
      // Something new since you were here starts you where it starts.
      // (Near the end, that's the end.)
      const since = el.querySelector<HTMLElement>(".rd-since");
      const at = since ? contentTop(el, since) - 24 : 0;
      if (since && at + el.clientHeight < el.scrollHeight) {
        stick.current = false;
        setTop(at);
        prevFromEnd.current = fromEnd(geometryOf(el));
      } else if (since || !o.place || !holdAt(o.place)) pin();
      place.current = stick.current ? null : placeOf(el);
      prev.current = geometryOf(el);
    } else pin();
    if (stick.current) seenAll();
    sync();
  }, [entries]);

  // Pictures, folds and the reply box change the height after the entries
  // land: stay at the end through that, or at a place just restored.
  const shown = !!entries;
  useEffect(() => {
    const el = scroller.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    let tall = el.scrollHeight;
    const watch = new ResizeObserver(() => {
      const h = hold.current;
      if (h && performance.now() < h.until && !stick.current) restore(h.at);
      else {
        hold.current = null;
        stayPut();
      }
      // A fold you opened at the end and closed again leaves you back at
      // the end with no scroll to say so: following takes up again.
      const g = geometryOf(el);
      if (!stick.current && g.scrollHeight < tall && nearEnd(g, REARM_PX)) {
        follow();
        seenAll();
      }
      tall = g.scrollHeight;
      pin();
      sync();
    });
    watch.observe(col);
    watch.observe(el);
    return () => watch.disconnect();
  }, [shown]);

  // Back from looking away: what's at the end now counts as read.
  const wasAway = useRef(away.current);
  useEffect(() => {
    if (wasAway.current && !away.current && stick.current) seenAll();
    wasAway.current = away.current;
  });

  // Where you were reading, kept as you go and saved as the thread closes.
  const keeping = useRef(0);
  const keepPlace = () => {
    if (keeping.current) return;
    keeping.current = requestAnimationFrame(() => {
      keeping.current = 0;
      const el = scroller.current;
      if (hold.current) keepReading();
      else stayPut();
      if (el) place.current = stick.current ? null : placeOf(el);
      // Scrolled back there yourself: there's nowhere to go back to.
      if (el && left && moved.current && near(el, left)) setLeft(null);
      lightTurn();
    });
  };
  // A layout cleanup, so the rows are still on the page to read.
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(keeping.current);
      const el = scroller.current;
      if (lastN.current === null) return;
      const at = (el?.isConnected && placeOf(el)) || place.current;
      // Not moved since it opened: the same place again. WebKit cuts a scroll
      // to whole pixels, so one read back would slip a little each visit.
      const same = at && o.place && at.n === o.place.n && Math.abs(at.offset - o.place.offset) < 2;
      setReadingAt(thread, stick.current ? null : same ? o.place! : at);
    },
    [],
  );

  // You moved: a restored place stops holding, and what a gesture does
  // decides following before its scroll event comes.
  const gesture = (g: Gesture, e: UIEvent<HTMLDivElement>) => {
    hold.current = null;
    moved.current = true;
    setJumped(false);
    const el = e.currentTarget;
    if (!reachesThread(e.target, el, gestureDirection(g))) return;
    if (stick.current && gestureLeavesEnd(g, geometryOf(el))) leaveEnd();
  };
  useEffect(() => {
    const up = () => (held.current = false);
    // A drag let go outside the window may send no pointerup: the next
    // move with no button down says so.
    const moved = (e: globalThis.PointerEvent) => held.current && !e.buttons && e.pointerType === "mouse" && up();
    const ends = ["pointerup", "pointercancel", "touchend", "touchcancel", "blur"] as const;
    for (const k of ends) window.addEventListener(k, up);
    window.addEventListener("pointermove", moved, { passive: true });
    return () => {
      for (const k of ends) window.removeEventListener(k, up);
      window.removeEventListener("pointermove", moved);
    };
  }, []);
  const inputs = {
    onWheel: (e: WheelEvent<HTMLDivElement>) => {
      if (e.deltaY !== 0 && !e.ctrlKey) gesture({ kind: "wheel", deltaY: e.deltaY }, e);
    },
    onTouchStart: (e: UIEvent<HTMLDivElement>) => {
      held.current = true;
      gesture({ kind: "touch-drag" }, e);
    },
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      const t = e.target as HTMLElement;
      if (!SCROLL_KEYS.has(e.key) || t.isContentEditable || t.closest("input, textarea, select")) return;
      // Space on a button presses it.
      if (e.key === " " && t.closest("button, summary, a")) return;
      if (!modifiedScrollKey(e) && !e.defaultPrevented && !e.nativeEvent.isComposing) gesture({ kind: "key", key: e.key, shift: e.shiftKey }, e);
    },
    // The scrollbar belongs to the scroller itself; content presses don't count.
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      held.current = true;
      gesture({ kind: "scrollbar-press" }, e);
    },
    // Opening a fold (steps, Worked for, what it thought) shows what's in it
    // where it is: the end lets go, so nothing pushes it up out of view.
    onClickCapture: (e: MouseEvent<HTMLDivElement>) => {
      const t = e.target as Element;
      const summary = t.closest("summary");
      const opens = summary ? !(summary.parentElement as HTMLDetailsElement | null)?.open : t.closest("[aria-expanded='false']");
      if (opens && stick.current) leaveEnd();
    },
  };

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const g = geometryOf(el);
    const programmatic = marks.consume(g.scrollTop, g.scrollHeight - g.clientHeight);
    if (!programmatic) hold.current = null;
    const was = stick.current;
    stick.current = nextFollowing({ following: was, programmatic, held: held.current, geometry: g, previous: prev.current, previousFromEnd: prevFromEnd.current });
    if (stick.current && !was) {
      gliding.current = false;
      hold.current = null;
      seenAll();
    }
    prev.current = g;
    prevFromEnd.current = fromEnd(g);
    sync(g);
    keepPlace();
    // Still following but left short of the end by something that isn't
    // you (content shrinking under a pin): back to it.
    if (stick.current && !programmatic && !gliding.current && !held.current && !nearEnd(g, REARM_PX)) pin();
  };

  // The turn you're reading, lit on the rail: the first of your messages in
  // the top third of the view, else the last one above it. Read off where
  // they are as you scroll (a few measures: they go down the page in
  // order), so a jump across the thread leaves the right one lit.
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const yours = useRef<HTMLElement[]>([]);
  const lightTurn = () => {
    const el = scroller.current;
    if (!el) return;
    const view = el.getBoundingClientRect();
    const rows = yours.current;
    // The first of them reaching below the view's top.
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].getBoundingClientRect().bottom > view.top) hi = mid;
      else lo = mid + 1;
    }
    const inView = rows[lo] && rows[lo].getBoundingClientRect().top <= view.top + el.clientHeight / 3;
    const at = inView ? rows[lo] : rows[lo - 1];
    setActiveTurn(at ? Number(at.dataset.n) : null);
  };
  /** Your messages changed (new entries, a fold): find them again. */
  const findActiveTurn = () => {
    yours.current = [...(scroller.current?.querySelectorAll<HTMLElement>(".rd-you[data-n]") ?? [])];
    lightTurn();
  };

  return { scroller, stick, moved, behind, toBottom, latestStart, onScroll, inputs, setTop, reading, pin, leaveEnd, follow, leaveForEnd, leavePlace, left, goBack, forgetPlace: () => setLeft(null), spot, goTo, activeTurn, findActiveTurn };
}
