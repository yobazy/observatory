// Which of a chat's messages show (LeadTalk.tsx): it opens on what you two
// said last, as a project lead's desk does, with the rest a click away. What's
// said while it's open adds below, and the older ones come in over what
// you're reading without moving it.
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { lastExchange, talkFrom } from "../nebula/deskSends";
import type { ChatItem } from "../nebula/projectChat";

const NO_ITEMS: ChatItem[] = [];

export function useTalkFold(all: ChatItem[], loaded: boolean, log: RefObject<HTMLElement | null>) {
  const [earlier, setEarlier] = useState(false);
  const anchor = useRef<string | null | undefined>(undefined);
  if (loaded && anchor.current === undefined) anchor.current = all[lastExchange(all)]?.key ?? null;
  const from = earlier ? 0 : talkFrom(all, anchor.current ?? null);
  const items = useMemo(() => (from ? all.slice(from) : all), [all, from]);
  const hidden = useMemo(() => (from ? all.slice(0, from) : NO_ITEMS).filter((it) => it.kind === "me" || it.kind === "pet").length, [all, from]);
  // How far what you're reading is from the end, to put it back there.
  const below = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = log.current;
    if (el && below.current !== null) el.scrollTop = el.scrollHeight - below.current;
    below.current = null;
  }, [earlier, log]);
  const showAll = () => {
    const el = log.current;
    if (el) below.current = el.scrollHeight - el.scrollTop;
    setEarlier(true);
  };
  /** Brings an older message in, for something about to scroll to it. */
  const reveal = () => {
    if (from) flushSync(showAll);
  };
  return { items, hidden, showAll, reveal };
}
