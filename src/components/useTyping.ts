// What you're typing in on a page whose keys also act on its cards, for
// Decisions (Inbox.tsx): the card whose box has the caret, and a guard so a
// box that goes from under your words doesn't turn the rest of them into
// keys (TypingGuard, decisionStep.ts).
import { useEffect, useLayoutEffect, useState } from "react";
import { TypingGuard } from "../nebula/decisionStep";

export const editable = (t: EventTarget | null): t is HTMLElement => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

/** The key of the card whose box has the caret, null with none. */
export const typingIn = (): string | null => (editable(document.activeElement) ? (document.activeElement.closest<HTMLElement>(".inbox-item")?.dataset.key ?? null) : null);

/** Whether a key that came to the page was meant for a box that's gone. */
export function useTypingGuard(): { takes: () => boolean; left: () => void } {
  const [it] = useState(() => {
    const guard = new TypingGuard();
    let box: HTMLElement | null = null;
    const check = () => {
      if (box && !box.isConnected) {
        box = null;
        guard.lost();
      }
    };
    return {
      check,
      takes: () => (check(), guard.takes()),
      left: () => {
        box = null;
        guard.left();
      },
      on: (e: Event) => {
        if (editable(e.target)) {
          box = e.target;
          guard.left();
        }
      },
      // A box taken off the page may say so too: only one still there was left.
      off: (e: Event) => {
        const el = e.target;
        queueMicrotask(() => {
          if (el === box && box?.isConnected && document.activeElement !== el) box = null;
        });
      },
    };
  });
  useLayoutEffect(it.check);
  useEffect(() => {
    window.addEventListener("focusin", it.on);
    window.addEventListener("focusout", it.off);
    window.addEventListener("pointerdown", it.left, true);
    return () => {
      window.removeEventListener("focusin", it.on);
      window.removeEventListener("focusout", it.off);
      window.removeEventListener("pointerdown", it.left, true);
    };
  }, [it]);
  return it;
}
