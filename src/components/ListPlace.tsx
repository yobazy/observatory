// Each list keeps its own place. Threads, Inbox and Chats take turns in one
// scroller, so one's scrolling moved the others, and Decisions, which has the
// page to itself, takes the whole column down. Dropped in as a child of the
// scroller, like ListMotion: it notes where the list showing is scrolled, and
// puts a list coming back where you left it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getState, setState, useAppState } from "../nebula/store";
import { cleanTag } from "../nebula/folders";
import type { ListPage } from "../nebula/sidebarLayout";

/** How long a list just shown takes to fill in. */
const SETTLE_MS = 600;

/** Where each list was left, for as long as the window is open. */
const tops = new Map<ListPage, number>();

export function ListPlace({ page }: { page: ListPage }) {
  const mark = useRef<HTMLSpanElement>(null);
  const showing = useRef(page);
  useLayoutEffect(() => {
    const box = mark.current?.parentElement;
    if (!box) return;
    showing.current = page;
    box.scrollTop = tops.get(page) ?? 0;
    // Rows that fill in just after (a branch's line) put it back to exactly
    // here; the browser keeping its own place through that would shift it.
    box.style.overflowAnchor = "none";
    const timer = window.setTimeout(() => (box.style.overflowAnchor = ""), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [page]);
  useLayoutEffect(() => {
    const box = mark.current?.parentElement;
    if (!box) return;
    const note = () => void tops.set(showing.current, box.scrollTop);
    box.addEventListener("scroll", note, { passive: true });
    return () => box.removeEventListener("scroll", note);
  }, []);
  return <span ref={mark} hidden />;
}

/** The filter's words, kept while Decisions has the page. Hiding the list
 *  yourself still drops them. */
let kept = "";

/** The filter over the projects. A "#tag" is a tag looked for across them: a
 *  project opened meanwhile turns its chip on, and ⌘K can set it. */
export function useListQuery() {
  const { tagFilter } = useAppState();
  // A tag picked while the list was away (⌘K sets it and shows the list in one
  // go) wins over the words kept: starting from those, the two effects below
  // would each undo the other.
  const [query, setQuery] = useState(() => (getState().tagFilter ? `#${getState().tagFilter}` : kept));
  const now = useRef(query);
  now.current = query;
  useLayoutEffect(() => {
    kept = "";
    return () => void (kept = getState().view === "inbox" ? now.current : "");
  }, []);
  const queryTag = query.trim().startsWith("#") ? cleanTag(query) || null : null;
  useEffect(() => {
    if (getState().tagFilter !== queryTag) setState({ tagFilter: queryTag });
  }, [queryTag]);
  useEffect(() => {
    if (tagFilter && tagFilter !== queryTag) setQuery(`#${tagFilter}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagFilter]);
  // Hiding the list drops its filter, so no chip comes on out of sight.
  useEffect(() => () => setState({ tagFilter: null }), []);
  return [query, setQuery] as const;
}
