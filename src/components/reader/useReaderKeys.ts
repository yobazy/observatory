// The Read view's keys while you're in it: ⌘F finds in the thread; ⌘↑/⌘↓ go
// from one of your messages to the one before or after, ⇧⌘↑/⇧⌘↓ to either
// end; ⌘↵ sends and opens the next thread; ⌃C stops the turn, as in its
// terminal. Typing, pasting or dictating with the focus anywhere else in the
// thread goes to the reply box, as it would in a terminal, or to Find while
// that's open. The reply box's
// own keys (↑ history, ⌥↵ steering, the Esc ladder) are in Composer.tsx.
import { readingArea } from "../../nebula/readingArea";
import { useEffect, useRef, type RefObject } from "react";
import { stopOnCtrlC } from "../../nebula/actions";
import type { Agent } from "../../nebula/types";

export interface ReaderKeys {
  agent: Agent;
  /** The Read view: keys count while focus is in it. */
  reader: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  /** The reply box, when there is one to type in. */
  box: RefObject<HTMLTextAreaElement | null>;
  /** Find's box, while Find is open: typing in the thread goes there. */
  finder: RefObject<HTMLInputElement | null>;
  closeFind: () => void;
  /** Stops following the end: these keys go somewhere you asked for. */
  leaveEnd: () => void;
  /** A subagent's sheet is open: the thread is out of reach, keys and all. */
  sheetOpen: boolean;
  /** Earlier turns are folded away, so ⌘↑ at the top opens them. */
  folded: boolean;
  waiting: boolean;
  find: () => void;
  unfold: () => void;
  unfoldAll: () => void;
  toBottom: (how: ScrollBehavior) => void;
  send: () => void;
  goNext: () => void;
}

/** Where typing has somewhere of its own to go: a field, or an enlarged
 *  picture, which has keys of its own. */
const takesKeys = (el: Element | null) => !!el?.closest("textarea, input, select, [contenteditable], .rd-big");

/** The reply box (or Find's, while it's open), if `at` is somewhere in the
 *  thread that typing should reach it from. */
function boxFrom(k: ReaderKeys, at: Element | null): HTMLTextAreaElement | HTMLInputElement | null {
  const box = k.finder.current ?? k.box.current;
  return box && !box.disabled && !k.sheetOpen && !!at && !!readingArea(k.reader.current)?.contains(at) && !takesKeys(at) ? box : null;
}

/** Into the box at its end, without the thread moving. */
function enter(box: HTMLTextAreaElement | HTMLInputElement) {
  box.focus({ preventScroll: true });
  box.setSelectionRange(box.value.length, box.value.length);
}

/** Listens once per thread; each key reads what's current. */
export function useReaderKeys(keys: ReaderKeys) {
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = now.current;
      const inside = readingArea(k.reader.current)?.contains(document.activeElement);
      if (!inside || k.sheetOpen || stopOnCtrlC(e, k.agent)) return;
      if (e.key === "Escape" && k.finder.current && !e.defaultPrevented && !takesKeys(document.activeElement)) {
        e.preventDefault();
        k.closeFind();
        return;
      }
      // A character typed in the thread: the box takes the focus before the
      // key lands, so it lands there. Space scrolls, and presses a button.
      if (!e.metaKey && !e.altKey && !e.ctrlKey && e.key.length === 1 && e.key !== " " && !e.isComposing && !e.defaultPrevented) {
        const box = boxFrom(k, document.activeElement);
        if (box) enter(box);
        return;
      }
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key === "f") {
        e.preventDefault();
        k.find();
        return;
      }
      const typing = (document.activeElement as HTMLElement).matches("textarea, input");
      // ⌘↵ after tapping an option, as from the box: send, then the next
      // thread. On a terminal prompt there's nothing to send: just go on.
      if (e.key === "Enter" && !e.shiftKey && !typing) {
        e.preventDefault();
        if (e.repeat) return;
        if (k.waiting) k.goNext();
        else k.send();
        return;
      }
      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || typing) return;
      const el = k.scroller.current;
      if (!el) return;
      e.preventDefault();
      const up = e.key === "ArrowUp";
      if (e.shiftKey) {
        if (up) {
          k.unfoldAll();
          k.leaveEnd();
          el.scrollTop = 0;
        } else k.toBottom("auto");
        return;
      }
      const top = el.getBoundingClientRect().top;
      const mine = [...el.querySelectorAll<HTMLElement>(".rd-you:not(.is-queued, .is-sending)")];
      const next = up ? mine.filter((m) => m.getBoundingClientRect().top < top - 4).pop() : mine.find((m) => m.getBoundingClientRect().top > top + 20);
      if (next) {
        k.leaveEnd();
        el.scrollTop +=next.getBoundingClientRect().top - top - 16;
      } else if (up && k.folded) k.unfold();
      else if (!up) k.toBottom("auto");
    };
    // A paste in the thread (⌘V, or a dictation app putting its words in)
    // goes through the box's own paste first, which files a long one and
    // drops hidden characters; what it leaves alone is typed in.
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      const box = text ? boxFrom(now.current, document.activeElement) : null;
      if (!box || !text) return;
      e.preventDefault();
      enter(box);
      const again = new ClipboardEvent("paste", { clipboardData: e.clipboardData, bubbles: true, cancelable: true });
      if (box.dispatchEvent(again)) document.execCommand("insertText", false, text);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
