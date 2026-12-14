// A list's motion, dropped in as the first child of the scrolling list it
// moves: rows glide to new places, fade in as they join and out as they go
// (useFlip.ts), and the open row's fill slides between rows
// (SlidingHighlight.tsx). `attr` names the data attribute rows carry their
// key in.
import { useAppState } from "../nebula/store";
import { useRef } from "react";
import { useFlip } from "./useFlip";
import { SlidingHighlight } from "./SlidingHighlight";

export function ListMotion({ attr, exit = true, highlight = true }: { attr: string; exit?: boolean; highlight?: boolean }) {
  // Each change to the app may move a row.
  useAppState();
  const mark = useRef<HTMLSpanElement>(null);
  useFlip(() => mark.current?.parentElement ?? null, { attr, enter: true, exit });
  return (
    <>
      <span ref={mark} hidden />
      {highlight && <SlidingHighlight />}
    </>
  );
}
