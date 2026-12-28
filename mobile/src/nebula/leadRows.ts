// A lead's chat as rows of plain data (S77): what each one shows and nothing
// it doesn't, so a row that says what it said is the very same object and
// isn't drawn again (LeadRow). Pure, so its tests run under Node.
import type { AskAction } from "@shared/nebula/leadActions";
import { chatPreview, runStarts, splitAsks, type ChatItem, type ChatTask } from "@shared/nebula/projectChat";
import type { ThreadMention } from "@shared/nebula/threadMentions";
import type { Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { chatDividers } from "./chatDividers";
import type { OutItem } from "./outbox";

/** One of the app's lines: a thread finished, a pull request opened. */
export type EventRow = { key: string; kind: "event"; text: string; thread?: string };

export type LeadRow =
  | { key: string; kind: "time"; label: string }
  | { key: string; kind: "me"; text: string }
  | { key: string; kind: "out"; item: OutItem }
  | EventRow
  /** A run of its updates, but the last, folded into one line. */
  | { key: string; kind: "events"; rows: EventRow[] }
  | { key: string; kind: "task"; task: ChatTask }
  | { key: string; kind: "ask"; ask: AskAction; done: string | null; n: number; at: number; thread?: string }
  | { key: string; kind: "said"; first: boolean; e: Entry }
  | { key: string; kind: "threads"; threads: ThreadMention[] }
  | { key: string; kind: "question"; first: boolean; text: string; live: boolean }
  | { key: string; kind: "typing"; first: boolean };

export interface LeadRowsOf {
  items: ChatItem[];
  /** The machine's threads, for their names and whether they're still there. */
  agents: Record<string, Agent>;
  /** Its latest reply while you've said nothing since: its questions take an Answer. */
  latest: number;
  /** The threads each reply names. */
  named: ReadonlyMap<number, ThreadMention[]>;
  /** Your messages on their way: those that failed, those going, those held. */
  failed: OutItem[];
  sent: OutItem[];
  queued: OutItem[];
  working: boolean;
}

/** This many updates in a row fold into a line that says how many, over the
 *  latest: a busy lead has dozens between two things it said to you. */
const FOLD_FROM = 4;

/** `rows` with each run of updates folded. A run is named by its first, so
 *  one opened stays open as more come. */
export function foldEvents(rows: readonly LeadRow[]): LeadRow[] {
  const out: LeadRow[] = [];
  let run: EventRow[] = [];
  const end = () => {
    if (run.length < FOLD_FROM) out.push(...run);
    else out.push({ key: `${run[0].key}+`, kind: "events", rows: run.slice(0, -1) }, run[run.length - 1]);
    run = [];
  };
  for (const r of rows) {
    if (r.kind === "event") run.push(r);
    else {
      end();
      out.push(r);
    }
  }
  end();
  return out;
}

export function leadRows({ items, agents, latest, named, failed, sent, queued, working }: LeadRowsOf): LeadRow[] {
  const out: LeadRow[] = [];
  const starts = runStarts(items);
  const times = chatDividers(items);
  for (const it of items) {
    const time = times.get(it.key);
    if (time) out.push({ key: `d${it.key}`, kind: "time", label: time });
    out.push(...rowsOf(it, starts.has(it.key)));
  }
  out.splice(0, out.length, ...foldEvents(out));
  for (const item of [...failed, ...sent, ...queued]) out.push({ key: item.id, kind: "out", item });
  const lastIsPet = items.length > 0 && items[items.length - 1].kind === "pet" && !sent.length && !queued.length;
  if (working) out.push({ key: "typing", kind: "typing", first: !lastIsPet });
  return out;

  function rowsOf(it: ChatItem, first: boolean): LeadRow[] {
    switch (it.kind) {
      case "me":
        return [{ key: it.key, kind: "me", text: it.text }];
      case "event": {
        const thread = it.thread && agents[it.thread] && !agents[it.thread].archived ? it.thread : undefined;
        return [{ key: it.key, kind: "event", text: it.answer ? `${it.text}\n${chatPreview(it.answer.text, 200)}` : it.text, thread }];
      }
      case "task":
        return [{ key: it.key, kind: "task", task: it.task }];
      case "ask":
        return [{ key: it.key, kind: "ask", ask: it.ask, done: it.done, n: it.n, at: it.at, thread: it.ask.what === "archive" ? agents[it.ask.agentId]?.name : undefined }];
      case "pet": {
        const { body, asks } = splitAsks(it.text);
        const threads = named.get(it.n);
        const live = it.n === latest && !sent.length;
        return [
          ...(body ? [{ key: it.key, kind: "said" as const, first, e: { n: it.n, kind: "claude" as const, text: body, at: it.at, steps: [] } }] : []),
          ...(threads ? [{ key: `${it.key}.threads`, kind: "threads" as const, threads }] : []),
          ...asks.map((q, i) => ({ key: `${it.key}.q${i}`, kind: "question" as const, first: !body && !i && first, text: q, live })),
        ];
      }
    }
  }
}
