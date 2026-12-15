// The Read view's draft: what's in its reply box, kept per thread
// (drafts.ts) as you type. What you typed in the terminal and didn't send
// comes over into it; a file sent from the Files list lands in it.
import { useEffect, useState, type RefObject } from "react";
import { sendInput } from "../../nebula/client";
import { draftFor, keepDraft, onDraftAdded } from "../../nebula/drafts";
import { rubOut, unsentLine } from "../../nebula/typed";
import { LEFT_IN_TERMINAL, canPickUp } from "../../nebula/termDraft";
import { readScreen } from "../../nebula/screen";
import { flash } from "../../nebula/store";
import type { Agent } from "../../nebula/types";

export interface Draft {
  draft: string;
  /** Set the draft from outside the box: the caret goes to its end. */
  setDraft: (text: string) => void;
  /** The box's own typing, with where the caret is. */
  type: (text: string, caret: number) => void;
  caret: number;
  setCaret: (at: number) => void;
}

export interface Pointed {
  entry: number;
  quote: string;
  shot: string | null;
  passage?: boolean;
  /** A message of your own, quoted (its hover toolbar's Reply). */
  mine?: boolean;
}

export function useDraft(agent: Agent, box: RefObject<HTMLTextAreaElement | null>): Draft {
  const [draft, setDraftState] = useState(() => draftFor(agent.id));
  const [caret, setCaret] = useState(0);
  const type = (text: string, at: number) => {
    keepDraft(agent.id, text);
    setDraftState(text);
    setCaret(at);
  };
  // Text set from elsewhere leaves the caret at its end, so a picker
  // doesn't open on where it used to be. Typing sets it right after.
  const setDraft = (text: string) => type(text, text.length);
  // What you typed in the terminal and didn't send comes over into the box,
  // and off the terminal's line: left there, it would go out unseen in
  // front of whatever you send from here.
  useEffect(() => {
    if (!agent.alive || agent.status === "needs_feedback") return;
    const line = unsentLine(agent.id);
    if (!line?.trim()) return;
    let live = true;
    // Unless it holds a folded paste or picture (termDraft.ts): rubbed out,
    // that would be gone, and the box can't hold it.
    void readScreen(agent)
      .catch(() => null)
      .then((screen) => {
        if (!live || unsentLine(agent.id) !== line) return;
        if (!canPickUp(line, screen)) return flash(LEFT_IN_TERMINAL, 6000);
        return sendInput({ Agent: agent.id }, rubOut(line)).then(
          () => {
            const had = draftFor(agent.id);
            setDraft(had.trim() ? `${had.trimEnd()}\n${line}` : line);
          },
          () => {},
        );
      });
    return () => {
      live = false;
    };
  }, []);
  // A file sent here from the Files list lands in the box, ready to say why.
  useEffect(
    () =>
      onDraftAdded((id) => {
        if (id !== agent.id) return;
        setDraftState(draftFor(id));
        requestAnimationFrame(() => {
          const el = box.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        });
      }),
    [agent.id],
  );
  return { draft, setDraft, type, caret, setCaret };
}
