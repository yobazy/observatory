// Text selected in a reply, offered as "Reply about this" beside it: where
// the selection is, and which reply it's in. Gone once nothing's selected.
import { useEffect, useState, type RefObject } from "react";

export interface Selected {
  entry: number;
  text: string;
  x: number;
  y: number;
}

export function useSelected(scroller: RefObject<HTMLDivElement | null>) {
  const [selected, setSelected] = useState<Selected | null>(null);
  const readSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    const reply = sel?.anchorNode?.parentElement?.closest<HTMLElement>(".rd-reply[data-n]");
    const reader = scroller.current?.parentElement;
    if (!text || !reply || !sel?.rangeCount || !reader || !reply.contains(sel.focusNode)) return setSelected(null);
    const at = sel.getRangeAt(0).getBoundingClientRect();
    const frame = reader.getBoundingClientRect();
    const edge = Math.min(frame.width / 2, 112);
    const x = Math.max(edge, Math.min(frame.width - edge, at.left - frame.left + at.width / 2));
    setSelected({ entry: Number(reply.dataset.n), text, x, y: Math.max(48, at.top - frame.top) });
  };
  useEffect(() => {
    const clear = () => !window.getSelection()?.toString().trim() && setSelected(null);
    document.addEventListener("selectionchange", clear);
    return () => document.removeEventListener("selectionchange", clear);
  }, []);
  return { selected, setSelected, readSelection };
}
