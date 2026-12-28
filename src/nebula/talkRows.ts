// The top lead's and the assistant's chat set as a talk that's quick to read
// (LeadTalk.tsx): what it said while it was still looking folds into one line
// over its answer, and work it passed on in one go is one line. And what the
// top lead handed over, with whether it went, for the desk beside it
// (TalkSide.tsx). Free of the app, so its tests run under plain Node.
import { parseActions } from "./leadLines.ts";
import { LINE_PREFIX } from "./lead.ts";
import { splitAsks, type ChatItem } from "./projectChat.ts";
import { readCard } from "./replycard.ts";

type Pet = Extract<ChatItem, { kind: "pet" }>;
export type TalkRow = { kind: "item"; key: string; item: ChatItem; at: number } | { kind: "steps"; key: string; steps: Pet[]; at: number };

/** Longer than this, or in parts, it's something said and not a step. */
const STEP_MAX = 280;
/** Said this long before the next, it stood on its own for a while; work
 *  passed on this far apart wasn't in one go. */
const STEP_GAP_S = 15 * 60;

const isStep = (it: ChatItem): it is Pet => {
  if (it.kind !== "pet" || it.text.length > STEP_MAX || it.text.includes("\n")) return false;
  return !splitAsks(it.text).asks.length && !readCard(it.text).asks.length;
};

const PASSED = "Passed to ";
const named = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** `items` as rows: each run of short notes that led to an answer as one
 *  row, never the last thing said, nor one `keep` names. */
export function talkRows(items: readonly ChatItem[], keep: (n: number) => boolean = () => false): TalkRow[] {
  const out: TalkRow[] = [];
  let passed: string[] = [];
  items.forEach((it, at) => {
    const next = items[at + 1];
    const last = out[out.length - 1];
    if (it.kind === "event" && !it.answer && it.text.startsWith(PASSED)) {
      const to = it.text.slice(PASSED.length).replace(/^Lead /, "");
      if (passed.length && last?.kind === "item" && last.item.kind === "event" && it.at - last.item.at <= STEP_GAP_S) {
        if (!passed.includes(to)) passed.push(to);
        last.item = { ...it, key: last.key, text: `${PASSED}${passed.length > 1 ? "the leads of " : "Lead "}${named(passed)}` };
        return;
      }
      passed = [to];
    } else passed = [];
    if (next?.kind === "pet" && isStep(it) && !keep(it.n) && next.at - it.at <= STEP_GAP_S) {
      if (last?.kind === "steps") last.steps.push(it);
      else out.push({ kind: "steps", key: `steps:${it.key}`, steps: [it], at });
    } else out.push({ kind: "item", key: it.key, item: it, at });
  });
  return out;
}

export interface Handed {
  key: string;
  project: string;
  brief: string;
  /** Unix seconds. */
  at: number;
  /** Told it went, or why not; null until the app has said. */
  went: boolean | null;
  why?: string;
}

const HANDED_S = 3 * 24 * 60 * 60;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What the top lead passed on in the last days, newest first: the latest to
 *  each project of what it was handed. */
export function handedOver(entries: readonly { n: number; kind: string; text: string; at: number }[], now = Date.now()): Handed[] {
  const all: Handed[] = [];
  for (const e of entries) {
    if (e.kind === "claude") {
      if (!e.text.includes("PASS ")) continue;
      parseActions(e.text).forEach((a, i) => {
        if (a.kind === "pass") all.push({ key: `${e.n}.${i}`, project: a.project, brief: a.brief, at: e.at, went: null });
      });
    } else if (e.kind === "you" && all.length) {
      for (const line of e.text.split("\n")) {
        if (!line.startsWith(LINE_PREFIX)) continue;
        const body = line.slice(LINE_PREFIX.length).trim();
        const ok = /^passed to Lead (.+)$/.exec(body);
        const no = /^refused PASS (.+?): (.*)$/.exec(body);
        const its = all.find((h) => h.went === null && same(h.project, ok?.[1] ?? no?.[1] ?? ""));
        if (its) Object.assign(its, ok ? { went: true } : { went: false, why: no![2] });
      }
    }
  }
  const out: Handed[] = [];
  for (const h of all.reverse()) if (now / 1000 - h.at < HANDED_S && !out.some((x) => same(x.project, h.project))) out.push(h);
  return out;
}

/** Its hello, by the hour. */
export const greeting = (hour: number): string => (hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening");
