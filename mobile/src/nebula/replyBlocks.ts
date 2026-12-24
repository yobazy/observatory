// What a reply's blocks (src/nebula/replyBlocks.ts, shared) mean for an
// answer sent from the phone: what's been put in a form or ticked goes along
// with the picks and the note, and the button that sends it says its name.
// Free of React Native, so its tests run under Node.
import { askingIn, heldBlocks, saidBy, heldIn, leftOut } from "@shared/nebula/blockHeld";
import { joined } from "@shared/nebula/blockForm";
import type { Card } from "@shared/nebula/replycard";
import { isCommand } from "@shared/nebula/steer";
import type { Agent } from "@shared/nebula/types";

/** Reply `n` of a thread's conversation, which what you put in is kept by. */
export const blocksId = (hostId: string, agent: Pick<Agent, "id" | "session_id">, n: number) => `${hostId}/${agent.id}:${agent.session_id ?? ""}:${n}`;

/** What goes along with an answer: its words, and each form's or list's name. */
export interface Along {
  text: string;
  names: string[];
}
export const NOTHING: Along = { text: "", names: [] };

/** What goes with `note` to reply `id`: what you've put in and not taken out
 *  again, or with `all` every form as it stands. A command goes alone. */
export function alongWith(id: string, card: Card, note: string, all = false): Along {
  if (isCommand(note)) return NOTHING;
  const said = all ? saidBy(askingIn(card), (raw) => heldIn(id, raw), note, true) : heldBlocks(id, card, note);
  const text = joined(said);
  return !text || (!all && text === leftOut(id)) ? NOTHING : { text, names: said.map((b) => b.name) };
}

/** The note that goes in the same message: with `all` (a form's own button)
 *  a command stays in its box, as it only works alone. */
export const noteBeside = (typed: string, all: boolean): string => (all && isCommand(typed) ? "" : typed);

/** Whether it has a form, which no tap on an option can answer. */
export const hasForm = (card: Card): boolean => askingIn(card).some(({ block }) => block.kind === "form");

/** Whether it has a form to fill in, or something left to tick. */
export const takesInput = (card: Card): boolean =>
  askingIn(card).some(({ block: b }) => b.kind === "form" || (b.kind === "checklist" && b.items.some((i) => i.state === "open")));

/** The first form's title, for a line that says what a card wants. */
export function formName(card: Card): string | null {
  for (const { block } of askingIn(card)) if (block.kind === "form") return block.title || "a few answers";
  return null;
}

/** The forms and lists are as they were when you filled them in. */
export const sameBlocks = (was: Card, now: Card): boolean => {
  const raws = (c: Card) => JSON.stringify(askingIn(c).map((a) => a.raw));
  return raws(was) === raws(now);
};
