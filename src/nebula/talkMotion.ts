// What moves when a lead's or the assistant's talk changes, with no DOM:
// useTalkMotion.ts measures the rows and plays this. A row that takes
// another's part (your message, once the log has it; the reply, in place of
// the dots) carries on from it, so nothing goes and comes back; the rest
// glide to their places, new ones come in and the gone fade where they were.

export type TalkKind = "sending" | "queued" | "me" | "typing" | "pet" | "other";

/** Where a row shows, in the view it's scrolled in. */
export interface Spot {
  kind: TalkKind;
  top: number;
  left: number;
  height: number;
}

export interface TalkPlan<K> {
  /** How far each row starts from its place. */
  glide: Map<K, { x: number; y: number }>;
  /** New rows, and how each comes: out of the box as you send, landing as a
   *  reply does, or fading in. */
  enter: Map<K, "send" | "land" | "fade">;
  /** The row each of these took over from. */
  took: Map<K, K>;
  /** Rows that went with nothing in their place. */
  leave: K[];
}

const MINE = new Set<TalkKind>(["sending", "queued", "me"]);

/** Which of the rows that went each new one takes over from: yours in the
 *  order they were sent, and the dots by the reply. */
export function takeovers<K>(gone: readonly [K, TalkKind][], came: readonly [K, TalkKind][]): Map<K, K> {
  const took = new Map<K, K>();
  // One that's in the log stays there: only what's on its way becomes another.
  const mine = gone.filter(([, kind]) => kind === "sending" || kind === "queued");
  for (const [key, kind] of came) {
    if (!MINE.has(kind)) continue;
    const from = mine.shift();
    if (from) took.set(key, from[0]);
  }
  const dots = gone.find(([, kind]) => kind === "typing");
  const reply = came.find(([, kind]) => kind === "pet" || kind === "typing");
  if (dots && reply) took.set(reply[0], dots[0]);
  return took;
}

/** The reply that just landed: new, and after all that had been said. Older
 *  ones brought back over the talk haven't. */
export function justLanded<K>(rows: readonly [K, TalkKind][], had: ReadonlySet<K>): K | null {
  let last = rows.length - 1;
  while (last >= 0 && !(had.has(rows[last][0]) && (rows[last][1] === "me" || rows[last][1] === "pet"))) last--;
  return rows.slice(last + 1).find(([key, kind]) => kind === "pet" && !had.has(key))?.[0] ?? null;
}

/** `was` and `now`: the rows near the view, by key. `gone` and `came`: every
 *  row that left or joined, measured or not. `sent`: a message of yours just
 *  left the box. */
export function talkPlan<K>(was: ReadonlyMap<K, Spot>, now: ReadonlyMap<K, Spot>, gone: readonly [K, TalkKind][], came: readonly [K, TalkKind][], view: number, sent: boolean): TalkPlan<K> {
  const glide: TalkPlan<K>["glide"] = new Map();
  const enter: TalkPlan<K>["enter"] = new Map();
  const took = takeovers(gone, came);
  const joined = new Set(came.map(([key]) => key));
  const shows = (s: Spot) => s.top + s.height > 0 && s.top < view;
  let flown = !sent;
  for (const [key, at] of now) {
    const from = was.get(took.get(key) ?? key);
    if (from) {
      const x = took.has(key) ? 0 : from.left - at.left;
      const y = from.top - at.top;
      // Further than a screen isn't a move to follow.
      if ((shows(at) || shows(from)) && Math.hypot(x, y) >= 0.5 && Math.abs(y) <= view) glide.set(key, { x, y });
    }
    if (!joined.has(key)) continue;
    const mine = MINE.has(at.kind);
    if (took.has(key) && mine) continue;
    if (mine && !flown) {
      enter.set(key, "send");
      flown = true;
    } else enter.set(key, at.kind === "pet" ? "land" : "fade");
  }
  // What came with a reply under it (its threads, what it asks) travels with it: they'd cross.
  const reply = came.find(([key, kind]) => kind === "pet" && took.has(key) && now.has(key))?.[0];
  const by = reply === undefined ? undefined : glide.get(reply);
  if (by) for (const [key, at] of now) if (joined.has(key) && !took.has(key) && enter.get(key) !== "send" && at.top > now.get(reply!)!.top) glide.set(key, { x: 0, y: by.y });
  const over = new Set(took.values());
  return { glide, enter, took, leave: gone.filter(([key]) => !over.has(key) && was.has(key) && shows(was.get(key)!)).map(([key]) => key) };
}

/** Where a talk that's followed scrolls to: its end, unless a reply just
 *  landed that's longer than the view. Then that reply's start, so it's read
 *  from its first line, and never back up from where you are. */
export function followTo(o: { end: number; scroll: number; landed: number | null }): number {
  return o.landed === null ? o.end : Math.min(o.end, Math.max(o.scroll, o.landed));
}
