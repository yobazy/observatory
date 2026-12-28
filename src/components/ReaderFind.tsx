import { hashOf } from "../nebula/map";
import { flash } from "../nebula/store";
import { useEffect, useRef, useState, type RefObject } from "react";
import { findAll, type Entry } from "../nebula/transcript";
import { setMessageOpen } from "../nebula/messageFold";
import { landingEntry, takeJump, useJump } from "../nebula/convoSearch";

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

/** The entry a match is in, from the reader's `data-n`. */
const entryOf = (r: Range) => Number(r.startContainer.parentElement?.closest("[data-n]")?.getAttribute("data-n") ?? -1);

// Highlights where the browser has them (CSS Custom Highlight API); without
// them, finding still moves you from one match to the next.
const highlights = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
const Mark = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

/** Every match of `query` in the thread's text, as ranges in reading order. */
function rangesIn(root: HTMLElement, query: string): Range[] {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // Buttons say what they do; they aren't the thread.
    acceptNode: (n) => (n.parentElement?.closest("button, .rd-copy") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const out: Range[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    for (const at of findAll(n.textContent ?? "", query)) {
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + query.length);
      out.push(r);
    }
  }
  return out;
}

/** Find in the thread (⌘F in the Read view): a bar over the top of it, Enter
 *  for the next match and ⇧Enter for the one before, Esc to close. */
export function ReaderFind({
  scroller,
  version,
  start,
  onClose,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  /** Changes when the thread does, so the matches are found again. */
  version: unknown;
  /** A search hit opened here: what to find, and from which turn. */
  start?: FindStart | null;
  onClose: () => void;
}) {
  const fresh = start && start.key > landed ? start : null;
  const [query, setQuery] = useState(fresh?.query ?? "");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const landing = useRef<FindStart | null>(null);
  useEffect(() => {
    if (!fresh) return;
    landed = fresh.key;
    landing.current = fresh;
    setQuery(fresh.query);
  }, [fresh?.key]);

  useEffect(() => {
    // After the replies' own effects (code coloring, PR links) have changed
    // their text, so the matches point at what's there.
    const frame = requestAnimationFrame(() => {
      const root = scroller.current?.querySelector<HTMLElement>(".rd-col");
      const found = root && query.trim() ? rangesIn(root, query) : [];
      setRanges(found);
      const land = landing.current;
      if (!land || land.query !== query) return;
      landing.current = null;
      // The first match from its turn on, else the last before it; with no
      // match at all (formatting split the words), the turn itself.
      const i = found.findIndex((r) => entryOf(r) >= land.n);
      if (found.length) setAt(i >= 0 ? i : found.length - 1);
      else scroller.current?.querySelector(`[data-n="${land.n}"]`)?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [query, version, start?.key]);
  useEffect(() => setAt(0), [query]);

  // Show the current match: open what folds it away, and scroll to it, but
  // only when you search or step; new replies arriving leave you where you are.
  const shownFor = useRef("");
  useEffect(() => {
    const r = ranges[Math.min(at, ranges.length - 1)];
    if (highlights && Mark) {
      highlights.set("rd-find", new Mark(...ranges));
      if (r) highlights.set("rd-find-now", new Mark(r));
      else highlights.delete("rd-find-now");
    }
    const el = scroller.current;
    const asked = `${query}\0${at}`;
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
    if (box.top < view.top + 48 || box.bottom > bottom - 16) el.scrollTop += box.top - view.top - (bottom - view.top) / 3;
  }, [ranges, at]);
  useEffect(
    () => () => {
      highlights?.delete("rd-find");
      highlights?.delete("rd-find-now");
    },
    [],
  );

  const step = (by: number) => ranges.length && setAt((i) => (i + by + ranges.length) % ranges.length);
  return (
    <div className="rd-find" role="search">
      <input
        ref={input}
        autoFocus
        value={query}
        placeholder="Find in this thread"
        aria-label="Find in this thread"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "f" && e.metaKey) {
            e.preventDefault();
            input.current?.select();
          }
        }}
      />
      <span className="rd-find-count">{query.trim() ? (ranges.length ? `${Math.min(at, ranges.length - 1) + 1} of ${ranges.length}` : "None") : ""}</span>
      <button className="link-btn" onClick={() => step(-1)} disabled={!ranges.length} aria-label="Previous match">
        ↑
      </button>
      <button className="link-btn" onClick={() => step(1)} disabled={!ranges.length} aria-label="Next match">
        ↓
      </button>
      <button className="link-btn" onClick={onClose} aria-label="Close find">
        ×
      </button>
    </div>
  );
}
