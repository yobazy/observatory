// What goes along with your next reply from the reply above it: the forms
// you've put something in and what you've ticked, shown by the reply box as
// your picks are, with a way to leave them out.
import { useState, useSyncExternalStore } from "react";
import { heldBlocks, heldChanges, onHeld } from "../../nebula/blockHeld";
import { joined } from "../../nebula/blockForm";
import { isCommand } from "../../nebula/steer";
import type { Card } from "../../nebula/replycard";

export interface Along {
  /** The forms and lists, by name; empty when nothing goes along. */
  names: string[];
  text: string;
  leaveOut: () => void;
  /** What still goes beside `block`, which a block sends itself. */
  beside: (block: string) => string;
}

/** `said`: what's on its way or queued. `typed`: what the box itself sends. */
export function useAlong(id: string, card: Card | null, said: string | null, typed: string): Along {
  useSyncExternalStore(onHeld, heldChanges);
  // Left out until you change something in them.
  const [out, setOut] = useState("");
  const beside = (has: string) => (card ? heldBlocks(id, card, `${said ?? ""}\n\n${has}`) : []);
  // A command takes nothing after it but its own words.
  const all = isCommand(typed) ? [] : beside(typed);
  const text = joined(all);
  const left = !!text && text === out;
  return {
    names: left ? [] : all.map((b) => b.name),
    text: left ? "" : text,
    leaveOut: () => setOut(text),
    beside: (block) => (left ? "" : joined(beside(`${typed}\n\n${block}`))),
  };
}
