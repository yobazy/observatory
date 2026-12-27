// A list that holds still under your finger. Rows come, go and change places
// by themselves as the agents work: while you touch the list, or it's still
// gliding, what it shows stays as it is and the news waits for it to stop.
// Then, at its top, the rows spring to their places as ever; further down,
// they change around the one you're looking at, which stays where it is.
// What you did yourself (a filter, a card answered) is never held.
import { useReducer, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { layoutNext } from "./motion";

/** Scrolled past this, in points, it isn't at its top. */
const TOP = 60;
/** After a drag, iOS says whether it glides on within this, in ms. */
const GLIDES_MS = 80;
/** What you did shows within this, in ms: later news isn't yours. */
const YOURS_MS = 600;

/** Whether a list is moving, and whether it's at its top once it isn't.
 *  `settled` is told as it comes to rest. */
export class Moving {
  private touched = false;
  private dragged = false;
  private glides = false;
  private y = 0;
  private wait: ReturnType<typeof setTimeout> | null = null;
  /** Further down than its top, as it last came to rest. */
  away = false;

  constructor(private settled: () => void) {}

  get now() {
    return this.touched || this.dragged || this.glides || this.wait !== null;
  }

  private rest() {
    if (this.now) return;
    this.away = this.y > TOP;
    this.settled();
  }

  private stopWait() {
    if (this.wait !== null) clearTimeout(this.wait);
    this.wait = null;
  }

  private restSoon() {
    this.stopWait();
    this.wait = setTimeout(() => {
      this.wait = null;
      this.rest();
    }, GLIDES_MS);
  }

  /** The list's handlers, the same ones for its life. */
  readonly on = {
    onTouchStart: () => void (this.touched = true),
    onTouchEnd: () => {
      this.touched = false;
      this.rest();
    },
    // Taken over by a scroll, which says so in a moment.
    onTouchCancel: () => {
      this.touched = false;
      this.restSoon();
    },
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void (this.y = e.nativeEvent.contentOffset.y),
    onScrollBeginDrag: () => {
      this.stopWait();
      this.dragged = true;
    },
    onScrollEndDrag: () => {
      this.dragged = false;
      this.restSoon();
    },
    onMomentumScrollBegin: () => {
      this.stopWait();
      this.glides = true;
    },
    // A scroll the app made ends with this too, with no beginning.
    onMomentumScrollEnd: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      this.glides = false;
      this.y = e.nativeEvent.contentOffset.y;
      this.rest();
    },
  };
}

/** The first row on screen stays where it is when those over it change. */
export const KEEP_PLACE = { minIndexForVisible: 0 } as const;

/** `rows` as the list should show them now. `sig` is what they are, keys
 *  joined: only a change of that waits. `on`: off, they pass straight through
 *  (typing a search, the screen out of sight). */
export function useSteady<T>(rows: T, sig: string, on = true) {
  const [, look] = useReducer((n: number) => n + 1, 0);
  const owed = useRef(false);
  const mine = useRef(0);
  const anchored = useRef(false);
  const moving = useRef<Moving | null>(null);
  moving.current ??= new Moving(() => {
    if (owed.current || moving.current!.away !== anchored.current) look();
  });
  const m = moving.current;
  const shown = useRef({ rows, sig });
  const did = Date.now() - mine.current < YOURS_MS;
  if (shown.current.sig === sig) {
    shown.current = { rows, sig };
    owed.current = false;
  } else if (on && m.now && !did) owed.current = true;
  else {
    // Set before the change commits.
    if (on && (did || !m.away)) layoutNext();
    shown.current = { rows, sig };
    owed.current = false;
  }
  anchored.current = m.away;
  // The next change is yours: it shows at once.
  const yours = useRef(() => void (mine.current = Date.now())).current;
  return { rows: shown.current.rows, yours, list: { ...m.on, maintainVisibleContentPosition: m.away ? KEEP_PLACE : undefined }, away: m.away };
}
