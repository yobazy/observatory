// What you're typing in on a page whose keys also act on its cards, for
// Decisions (Inbox.tsx): a box that goes from under your words doesn't turn
// the rest of them into keys (TypingGuard, decisionStep.ts).
import { useEffect, useLayoutEffect, useState } from "react";
import { TypingGuard } from "../nebula/decisionStep";

export const editable = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

/** The key of the card whose box has the caret, null with none. */
export const typingIn = (): string | null => (editable(document.activeElement) ? (document.activeElement.closest<HTMLElement>(".inbox-item")?.dataset.key ?? null) : null);

export interface Typing {
  /** Whether a key that came to the page was meant for a box that's gone. */
  takes: () => boolean;
  /** Looks whether the box you were in has gone; for what changes a card
   *  without the page rendering again. */
  check: () => void;
  /** A key showed you're typing with no box to type in. */
  stray: () => void;
}

export function useTyping(): Typing {
  const [it] = useState(() => {
    const guard = new TypingGuard();
    // The box you're in, until you leave it: by Esc, Tab or a click
    // elsewhere. Losing the caret any other way isn't your doing.
    let box: HTMLElement | null = null;
    const left = () => {
      box = null;
      guard.left();
    };
    const check = () => {
      if (!box || (document.activeElement === box && !box.closest("[inert]"))) return;
      box = null;
      guard.lost();
    };
    return {
      check,
      stray: () => guard.lost(),
      takes: () => (check(), guard.takes()),
      onFocus: (e: Event) => {
        if (editable(e.target)) box = e.target;
      },
      onKey: (e: KeyboardEvent) => {
        // Enter in an answer of your own is done with it (CardAsks.tsx SomethingElse).
        const done = e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target instanceof Element && e.target.matches(".rd-change-words, .rd-own");
        if (e.key === "Escape" || e.key === "Tab" || done) left();
        else if (editable(e.target)) box = e.target;
      },
      onPointer: (e: Event) => {
        if (!(box && e.target instanceof Node && box.contains(e.target))) left();
      },
    };
  });
  useLayoutEffect(it.check);
  useEffect(() => {
    window.addEventListener("focusin", it.onFocus);
    window.addEventListener("keydown", it.onKey, true);
    window.addEventListener("pointerdown", it.onPointer, true);
    return () => {
      window.removeEventListener("focusin", it.onFocus);
      window.removeEventListener("keydown", it.onKey, true);
      window.removeEventListener("pointerdown", it.onPointer, true);
    };
  }, [it]);
  return it;
}
