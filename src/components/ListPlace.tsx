// Each list keeps its own place. Threads, Inbox and Chats take turns in one
// scroller, so one's scrolling moved the others, and Decisions, which has the
// page to itself, takes the whole column down. Dropped in as a child of the
// scroller, like ListMotion: it notes where the list showing is scrolled, and
// puts a list coming back where you left it.
import { useLayoutEffect, useRef, useState } from "react";
import { getState } from "../nebula/store";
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

export function useListQuery() {
  const [query, setQuery] = useState(kept);
  const now = useRef(query);
  now.current = query;
  useLayoutEffect(() => {
    kept = "";
    return () => void (kept = getState().view === "inbox" ? now.current : "");
  }, []);
  return [query, setQuery] as const;
}
