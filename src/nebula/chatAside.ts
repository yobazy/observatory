// What a lead's log holds that isn't you two talking: another thread's
// question and what it was told, and the list of leads the top lead is sent.
// projectChat.ts shows each as one small line, or none. Free of the app, for
// its tests and the phone.
import { LINE_PREFIX } from "./lead.ts";

const ASKED = /^\[question from session "(.*?)"\]\s*([\s\S]*?)(?:\s*Answer concisely; your reply is returned to the asking session\.)?\s*$/;

/** Another thread's `nebula ask`: who asks, and what. Null for your words. */
export function threadQuestion(text: string): { from: string; question: string } | null {
  const m = ASKED.exec(text.replace(/<\/?pasted_content\b[^>]*>/g, "").trim());
  if (!m) return null;
  return { from: m[1] === "external nebula CLI" ? "A thread" : m[1], question: m[2].replace(/\s+/g, " ").trim() };
}

/** The leads a roster line lists, by name; null for any other line. */
export function rosterNames(line: string): string[] | null {
  const m = line.startsWith(LINE_PREFIX) ? /^leads: (.*)$/.exec(line.slice(LINE_PREFIX.length).trim()) : null;
  return m && [...m[1].matchAll(/(?:^|, )Lead (.+?) \(/g)].map((x) => x[1]);
}

/** The leads its starting prompt listed, "- Lead shop: /code/shop". */
export function promptLeads(prompt: string): string[] {
  return [...prompt.matchAll(/^- Lead (.+?): [/~]/gm)].map((m) => m[1]);
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** What changed from one list of leads to the next, in words; null when
 *  nothing did. */
export function rosterChange(was: readonly string[], now: readonly string[]): string | null {
  const gone = was.filter((n) => !now.includes(n));
  const came = now.filter((n) => !was.includes(n));
  const said = (names: string[], verb: string) => (names.length ? [`${list(names)}'s ${names.length > 1 ? "leads" : "lead"} ${verb}`] : []);
  return [...said(came, "started"), ...said(gone, "stopped")].join("; ") || null;
}

/** A lead's starting prompt, and not a first message of yours after /clear. */
export const isOpening = (text: string) => /^\s*You are the (top )?lead\b/.test(text);
