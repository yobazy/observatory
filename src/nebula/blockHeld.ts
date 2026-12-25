// What you've put in a reply's forms and lists and not sent, kept by the
// reply as a draft's words are, and the message it makes.
import { keptPicks } from "./keptPicks.ts";
import { formAnswers, formSaid, joined, put, ticksDone, ticksSaid, type Said, type Values } from "./blockForm.ts";
import { partsOf, type Block } from "./replyBlocks.ts";
import { markReasons } from "./needsYouWhy.ts";
import type { Card } from "./replycard.ts";

const kept = keptPicks<Values>("observatory.blocks", (v) => !Object.keys(v).length);

/** A short name for a block's text, so two in a reply are kept apart. */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
const keyOf = (id: string, raw: string) => `${id}:${hash(raw)}`;

/** What you've put in the block of reply `id` whose text is `raw`. */
export const heldIn = (id: string, raw: string): Values => kept.get(keyOf(id, raw)) ?? {};
export const holdIn = (id: string, raw: string, v: Values) => {
  kept.set(keyOf(id, raw), v);
  changed();
};
/** All of it, and all of it back: the phone has no localStorage, and keeps
 *  this with its drafts (mobile's keep.ts). What's put in since stays. */
export const allHeld = (): Record<string, Values> => Object.fromEntries(kept.all());
export function restoreHeld(was: Record<string, Values>) {
  for (const [k, v] of Object.entries(was)) if (!kept.get(k)) kept.set(k, v);
  changed();
}
const changed = () => {
  changes++;
  listeners.forEach((l) => l());
};
/** What you took out of your next reply, by the reply it's from: it stays
 *  out, wherever you look meanwhile, until you change something in it. */
const out = new Map<string, string>();
export const leftOut = (id: string) => out.get(id) ?? "";
export const leaveOut = (id: string, text: string) => {
  out.set(id, text);
  changed();
};
let changes = 0;
const listeners = new Set<() => void>();
/** How often anything here has changed, for what shows it (useAlong.ts). */
export const heldChanges = () => changes;
export function onHeld(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export type Asking = { block: Block; raw: string };
/** The forms and lists of a card, wherever they are in it. */
export const askingIn = (card: Pick<Card, "body" | "asks" | "asksNote" | "details">): Asking[] =>
  [card.body, ...card.asks.map((a) => a.text), markReasons(card.asksNote), card.details ?? ""]
    .flatMap((t) => partsOf(t))
    .flatMap((p) => ("block" in p && (p.block.kind === "form" || p.block.kind === "checklist") ? [p] : []));

/** What you've put in reply `id` that `said` doesn't have. */
export const heldBlocks = (id: string, card: Parameters<typeof askingIn>[0], said: string): Said[] => saidBy(askingIn(card), (raw) => heldIn(id, raw), said);

/** What they say: every list with something ticked, and every form you've
 *  put something in, or with `every` all of them. Not what `said` has
 *  already. */
export function saidBy(asking: readonly Asking[], held: (raw: string) => Values, said = "", every = false): Said[] {
  return asking.flatMap(({ block: b, raw }) => {
    const v = held(raw);
    if (b.kind === "form") return (every || Object.keys(v).length) && !formSaid(b, said) ? [formAnswers(b, v)] : [];
    if (b.kind !== "checklist") return [];
    const open = b.items.filter((i) => i.state === "open").map((i) => i.text);
    const gone = ticksSaid(b.title, open, said);
    const ticked = open.filter((t) => put(v, t) && !gone.includes(t));
    return ticked.length ? [ticksDone(b.title, ticked, open)] : [];
  });
}
export const heldText = (...a: Parameters<typeof saidBy>): string => joined(saidBy(...a));
