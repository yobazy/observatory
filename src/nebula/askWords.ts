// How a permission prompt is asked on its card: "Okay to send this email?",
// with Send and Don't send, in place of "Do you want to proceed?", Yes and No.
// Only the words on screen change: a pick still goes by the choice's own key,
// and one worded any other way than these is shown as it is.
import { cardOf, type AskCard } from "./askCard.ts";
import type { Choice, Question } from "./question.ts";

interface Asked {
  /** After "Okay to". */
  what: string;
  /** Its buttons, when better than Allow and Don't allow. */
  yes?: string;
  no?: string;
}

const SEND = { yes: "Send", no: "Don't send" };
const DELETE = { yes: "Delete", no: "Don't delete" };

/** The tools worth their own words, by app and what the tool is called. */
const KNOWN: [RegExp, RegExp, Asked][] = [
  [/^gmail$/i, /^send (?:message|email|draft)$/i, { what: "send this email", ...SEND }],
  [/^gmail$/i, /^reply(?: all)?$/i, { what: "send this reply", ...SEND }],
  [/^gmail$/i, /^forward$/i, { what: "forward this email", yes: "Forward", no: "Don't forward" }],
  [/^gmail$/i, /^create draft$/i, { what: "save this draft", yes: "Save draft", no: "Don't save" }],
  [/calendar/i, /^create events?$/i, { what: "add this to your calendar", yes: "Add", no: "Don't add" }],
  [/calendar/i, /^update event$/i, { what: "change this event", yes: "Change", no: "Don't change" }],
  [/calendar/i, /^delete event$/i, { what: "delete this event", ...DELETE }],
  [/^(?:slack|discord|telegram|whats ?app)$/i, /^(?:send|post) (?:a )?message$/i, { what: "send this message", ...SEND }],
  [/^supabase$/i, /^execute sql$/i, { what: "run this SQL on your database", yes: "Run", no: "Don't run" }],
  [/^supabase$/i, /^apply migration$/i, { what: "change your database with this migration", yes: "Run", no: "Don't run" }],
];

/** A tool named as something it does, by its first word. */
const VERB = /^(?:add|append|apply|archive|assign|cancel|clear|complete|convert|copy|create|delete|download|duplicate|edit|execute|export|fetch|find|forward|get|import|insert|link|list|log|mark|merge|move|open|pause|play|post|publish|query|read|remove|rename|reorder|reply|reset|restore|resume|run|save|search|send|set|share|skip|start|stop|submit|trash|update|upload|view|write)\b/i;

function askedOf(card: AskCard): Asked {
  const app = card.app!;
  // "Notion create pages" in Notion says it twice.
  const title = card.title!.toLowerCase().startsWith(`${app.toLowerCase()} `) ? card.title!.slice(app.length + 1) : card.title!;
  // One told only to save a draft, or to try it out, doesn't send.
  const holds = card.fields.some((f) => /^(?:is )?(?:draft|dry run)$/i.test(f.name ?? "") && /^(?:yes|true)$/i.test(f.value));
  const known = !holds && KNOWN.find(([a, t]) => a.test(app) && t.test(title));
  if (known) return known[2];
  const tool = title.toLowerCase();
  // Only a tool known to send says Send: "send message draft" may not.
  if (/^send\b/.test(tool)) return { what: `${tool} with ${app}` };
  // It can be taken out again, so it isn't Delete.
  const trashed = /^trash (message|thread|file)$/.exec(tool)?.[1];
  if (trashed) return { what: `move this ${trashed} to the trash in ${app}`, yes: "Move to trash", no: "Don't move" };
  if (/^delete\b/.test(tool) && !holds) return { what: `${tool} in ${app}`, ...DELETE };
  return { what: VERB.test(tool) ? `${tool} in ${app}` : `use “${title}” in ${app}` };
}

/** Whether the question names the thing itself, so the connector's own words
 *  for the tool add nothing. */
export const saysAll = (card: AskCard): boolean => /\b(?:this|your)\b/.test(askedOf(card).what);

/** A connector's question: "Okay to send this email?". */
export const okayTo = (card: AskCard): string => `Okay to ${askedOf(card).what}?`;

const PROCEED = /^do you want to proceed\?$/i;

/** The connector's card that asks the prompt's question itself; null when the
 *  prompt asks something else, which then has to be said. */
export const askingCard = (q: Pick<Question, "prompt" | "panel">): AskCard | null => {
  const card = PROCEED.test(q.prompt) ? cardOf(q) : null;
  return card?.app ? card : null;
};

/** The question as the card asks it, or as it is. */
export function askedAs(q: Pick<Question, "prompt" | "panel">): string {
  if (!PROCEED.test(q.prompt)) return q.prompt;
  const card = cardOf(q);
  return !card ? q.prompt : card.leave ? card.leave.ask : card.app ? okayTo(card) : "Okay to run this?";
}

/** What a choice of a connector's prompt says on its button. */
export function choiceAs(q: Pick<Question, "prompt" | "panel">, c: Pick<Choice, "label">): string {
  const card = askingCard(q);
  if (!card) return c.label;
  const { yes = "Allow", no = "Don't allow" } = askedOf(card);
  if (/^yes$/i.test(c.label)) return yes;
  if (/^no$/i.test(c.label)) return no;
  if (/^yes, and don'?t ask again for this tool in this project$/i.test(c.label)) return "Always allow in this project";
  return c.label;
}
