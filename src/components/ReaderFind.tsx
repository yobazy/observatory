import { hashOf } from "../nebula/map";
import { flash } from "../nebula/store";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { findAll, type Entry } from "../nebula/transcript";
import { setMessageOpen } from "../nebula/messageFold";
import { landingEntry, takeJump, useJump } from "../nebula/convoSearch";
import type { ReadingAt } from "../nebula/readingPosition";
import type { Find } from "./reader/useFind";
import type { useReaderScroll } from "./reader/useReaderScroll";

/** Where find starts: `query`, at its first match from entry `n` on (-1:
 *  from the top). */
export interface FindStart {
  query: string;
  n: number;
  key: number;
}

/** A Search conversations hit opened on this thread (convoSearch.ts's jump):
 *  once its turns are read, open what's folded over the turn it lands on,
 *  open find, and say where find starts. */
export function useLanding(
  agentId: string,
  entries: Entry[] | undefined,
  foldTo: number | null,
  unfold: (on: boolean) => void,
  find: (on: boolean) => void,
): FindStart | null {
  const jump = useJump(agentId);
  const [start, setStart] = useState<FindStart | null>(null);
  useEffect(() => {
    if (!jump || !entries?.length) return;
    const exact = jump.exact;
    if (exact && !entries.some(e => e.kind === "claude" && e.n === exact.entry && e.at === exact.sourceAt && hashOf(e.text) === exact.fingerprint)) {
      takeJump(jump.key);
      flash("Saved reply changed or unavailable. The saved text is still in Memory.");
      return;
    }
    const n = exact?.entry ?? landingEntry(entries, jump.query, jump.at);
    // Shown on the next render, and this runs again.
    if (n !== null && foldTo !== null && n < foldTo) return unfold(true);
    takeJump(jump.key);
    find(true);
    setStart({ query: jump.query, n: n ?? -1, key: jump.key });
  }, [jump, entries, foldTo]);
  return start;
}

/** The newest landing find has started from: each starts it once, so ⌘F
 *  later opens find empty. */
let landed = 0;

// Highlights where the browser has them (CSS Custom Highlight API); without
// them, finding still moves you from one match to the next.
const highlights = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
const Mark = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

/** A match: where it is in the text, and the column's child it's in. A Range
 *  is made only for the ones drawn: a letter matches tens of thousands of
 *  times in a long thread, and WebKit takes a second or more to draw those. */
interface Match {
  node: Text;
  from: number;
  to: number;
  row: Element;
}

/** The match as a range; null once its text has changed under it. */
function rangeOf(m: Match | undefined): Range | null {
  if (!m || m.to > m.node.length) return null;
  const r = document.createRange();
  r.setStart(m.node, m.from);
  r.setEnd(m.node, m.to);
  return r;
}

/** The entry a match is in, from the reader's `data-n`. */
const entryOf = (m: Match) => Number(m.node.parentElement?.closest("[data-n]")?.getAttribute("data-n") ?? -1);

/** Every match of `query` in the thread's text, in reading order. */
function matchesIn(col: HTMLElement, query: string): Match[] {
  const out: Match[] = [];
  for (const row of col.children) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
      // Buttons say what they do; they aren't the thread.
      acceptNode: (n) => (n.parentElement?.closest("button, .rd-copy") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null)
      for (const at of findAll(n.data, query)) out.push({ node: n, from: at, to: at + query.length, row });
  }
  return out;
}

/** The first match at or below the place you're reading from, else the last
 *  one above it. */
function startAt(found: Match[], place: ReadingAt | null): number {
  if (!place) return 0;
  const below = (m: Match) => {
    const n = entryOf(m);
    if (n !== place.n) return n > place.n;
    // Folded away, it's where its fold is.
    const shut = m.node.parentElement?.closest("details:not([open])");
    const box = (shut ?? rangeOf(m))?.getBoundingClientRect();
    return !!box && box.bottom - m.row.getBoundingClientRect().top > place.offset;
  };
  const i = found.findIndex(below);
  return i >= 0 ? i : Math.max(0, found.length - 1);
}

/** The matches within a screen of what's in view. */
function nearView(scroller: HTMLElement, found: Match[]): Match[] {
  const view = scroller.getBoundingClientRect();
  const near = new Map<Element, boolean>();
  return found.filter(({ row }) => {
    let is = near.get(row);
    if (is === undefined) {
      const box = row.getBoundingClientRect();
      near.set(row, (is = box.bottom > view.top - view.height && box.top < view.bottom + view.height));
    }
    return is;
  });
}

/** Find in the thread (⌘F in the Read view): a bar over the top of it, Enter
 *  for the next match and ⇧Enter for the one before. It starts from where
 *  you are; Esc closes it and goes back there, × stays at the match. */
export function ReaderFind({
  find,
  scroll,
  version,
}: {
  find: Find;
  scroll: ReturnType<typeof useReaderScroll>;
  /** Changes when the thread does, so the matches are found again. */
  version: unknown;
}) {
  const { scroller } = scroll;
  const { box: input, landing: start } = find;
  const fresh = start && start.key > landed ? start : null;
  const [query, setQuery] = useState(fresh?.query ?? "");
  const [found, setFound] = useState<Match[]>([]);
  const [at, setAt] = useState(0);
  const landing = useRef<FindStart | null>(null);
  useEffect(() => {
    if (!fresh) return;
    landed = fresh.key;
    landing.current = fresh;
    setQuery(fresh.query);
  }, [fresh?.key]);

  // Where the search starts from: the same place as you type a word, and
  // where you've got to once you step on or press ⌘F again.
  const base = find.base;
  const searched = useRef("");
  useEffect(() => {
    // After the replies' own effects (code coloring, PR links) have changed
    // their text, so the matches point at what's there.
    const frame = requestAnimationFrame(() => {
      const col = scroller.current?.querySelector<HTMLElement>(".rd-col");
      const all = col && query.trim() ? matchesIn(col, query) : [];
      setFound(all);
      const land = landing.current;
      if (land && land.query === query) {
        landing.current = null;
        searched.current = query;
        // The first match from its turn on, else the last before it; with no
        // match at all (formatting split the words), the turn itself.
        const i = all.findIndex((m) => entryOf(m) >= land.n);
        if (all.length) setAt(i >= 0 ? i : all.length - 1);
        else scroller.current?.querySelector(`[data-n="${land.n}"]`)?.scrollIntoView({ block: "start" });
        return;
      }
      if (searched.current === query) return;
      searched.current = query;
      base.current ??= scroll.spot();
      setAt(startAt(all, base.current.at));
    });
    return () => cancelAnimationFrame(frame);
  }, [query, version, start?.key]);

  // Show the current match: open what folds it away, and scroll to it, but
  // only when you search or step; new replies arriving leave you where you are.
  const shownFor = useRef("");
  const now = Math.min(at, found.length - 1);
  useEffect(() => {
    const r = rangeOf(found[now]);
    const el = scroller.current;
    const asked = `${searched.current}\0${at}`;
    if (!r || !el || shownFor.current === asked) return;
    shownFor.current = asked;
    for (let d = r.startContainer.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
    // A long message of yours, folded: it opens, and stays open after.
    const long = r.startContainer.parentElement?.closest<HTMLElement>(".rd-long")?.dataset.fold;
    if (long) setMessageOpen(long, true);
    const box = r.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    // The foot of the scroller runs on behind the reply box (useDockInset.ts).
    const bottom = view.bottom - (parseFloat(getComputedStyle(el).getPropertyValue("--rd-inset")) || 0);
    if (box.top >= view.top + 48 && box.bottom <= bottom - 16) return;
    // A reply still coming in would take a follower back to the end.
    scroll.leaveEnd();
    el.scrollTop += box.top - view.top - (bottom - view.top) / 3;
  }, [found, now]);

  // Draw the matches near the view, again as it moves or its rows change size.
  useEffect(() => {
    const el = scroller.current;
    const col = el?.querySelector(".rd-col");
    if (!highlights || !Mark || !el || !col || !found.length) return;
    let frame = 0;
    let drawn = "";
    const draw = () => {
      frame = 0;
      const near = nearView(el, found);
      const which = near.length ? `${found.indexOf(near[0])} ${near.length}` : "";
      if (which === drawn) return;
      drawn = which;
      highlights.set("rd-find", new Mark(...near.map(rangeOf).filter((r) => r !== null)));
    };
    const soon = () => (frame ||= requestAnimationFrame(draw));
    draw();
    const r = rangeOf(found[now]);
    if (r) highlights.set("rd-find-now", new Mark(r));
    const sizes = new ResizeObserver(soon);
    sizes.observe(col);
    sizes.observe(el);
    el.addEventListener("scroll", soon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      el.removeEventListener("scroll", soon);
      highlights.delete("rd-find");
      highlights.delete("rd-find-now");
    };
  }, [found, now]);

  const step = (by: number) => {
    if (!found.length) return;
    base.current = null;
    setAt((now + by + found.length) % found.length);
  };
  // A click on a button leaves the keyboard in the box.
  const stay = (e: MouseEvent) => e.preventDefault();
  return (
    <div
      className="rd-find"
      role="search"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        find.close(true);
      }}
    >
      <input
        ref={input}
        autoFocus
        value={query}
        placeholder="Find in this thread"
        aria-label="Find in this thread"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }}
      />
      <span className="rd-find-count">{query.trim() && searched.current === query ? (found.length ? `${now + 1} of ${found.length}` : "None") : ""}</span>
      <button className="link-btn" onMouseDown={stay} onClick={() => step(-1)} disabled={!found.length} aria-label="Previous match">
        ↑
      </button>
      <button className="link-btn" onMouseDown={stay} onClick={() => step(1)} disabled={!found.length} aria-label="Next match">
        ↓
      </button>
      <button className="link-btn" onMouseDown={stay} onClick={() => find.close(false)} aria-label="Close find" title="Close and stay here (Esc goes back to where you were)">
        ×
      </button>
    </div>
  );
}
