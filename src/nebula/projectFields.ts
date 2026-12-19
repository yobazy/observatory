// A project's settings where every app on the machine can reach them (S95):
// the card's fields the phone changes, kept as strings in nebula's own
// settings under `projects[<repo>]` (write_project_setting, beside the TUI's
// run_command), so the phone reads and writes them through the serve. The
// desktop's card (cards.ts, localStorage) stays what the app reads; this
// keeps the two in step: a field the file changed since the desktop last
// looked goes into the card, and one the card changed goes into the file.
// Pure, so its tests run under Node.
import type { ProjectCard } from "./cards.ts";
import { careDefaultOf } from "./care.ts";

/** The fields, as nebula's settings name them under the project's entry. */
export const FIELDS = [
  "description",
  "permissions",
  "lead_decides",
  "care",
  "keep_to_project",
  "where_tasks_run",
  "tasks_at_once",
  "start_from",
  "push_after_turn",
  "checks",
  "checks_off",
  "daily_budget",
  "shared_files",
] as const;
export type Field = (typeof FIELDS)[number];

/** Written by the desktop only: the phone shows them, never changes them. */
const SHOWN_ONLY: ReadonlySet<Field> = new Set(["shared_files"]);

/** One project's fields, as strings; a field at its default is left out. */
export type Entry = Partial<Record<Field, string>>;

const permission = (x: string) => (x === "ask" || x === "review" || x === "free" ? x : undefined);

/** The card's fields as the file keeps them. */
export function entryOf(card: ProjectCard): Entry {
  const out: Entry = {};
  const put = (f: Field, v: string | undefined) => {
    if (v) out[f] = v;
  };
  put("description", card.description.trim());
  put("permissions", card.permissions);
  put("lead_decides", card.leadDecides);
  put("care", card.care);
  put("keep_to_project", card.scopeOff ? "off" : undefined);
  put("where_tasks_run", card.policy === "shared" ? "shared" : undefined);
  put("tasks_at_once", card.policy === "shared" && card.concurrency > 1 ? String(card.concurrency) : undefined);
  put("start_from", card.startFrom);
  put("push_after_turn", card.pushAfterTurn ? "on" : undefined);
  put("checks", card.checks?.join("\n"));
  put("checks_off", card.reviewOff ? "on" : undefined);
  put("daily_budget", card.dailyBudget ? String(card.dailyBudget) : undefined);
  put("shared_files", card.sharedFiles?.map((f) => `${f.mode} ${f.path}`).join("\n"));
  return out;
}

/** What one field's string means for the card ("" is its default). */
export function cardPatch(field: Field, v: string): Partial<ProjectCard> {
  switch (field) {
    case "description":
      return { description: v };
    case "permissions":
      return { permissions: permission(v) };
    case "lead_decides":
      return { leadDecides: v || undefined };
    case "care":
      return { care: careDefaultOf(v) };
    case "keep_to_project":
      return { scopeOff: v === "off" ? true : undefined };
    case "where_tasks_run":
      return { policy: v === "shared" ? "shared" : "isolated" };
    case "tasks_at_once": {
      const n = Math.floor(Number(v));
      return { concurrency: n >= 1 ? n : 1 };
    }
    case "start_from":
      return { startFrom: v || undefined };
    case "push_after_turn":
      return { pushAfterTurn: v === "on" };
    case "checks":
      return { checks: v.split("\n").map((c) => c.trim()).filter(Boolean) };
    case "checks_off":
      return { reviewOff: v === "on" ? true : undefined };
    case "daily_budget": {
      const n = Number(v);
      return { dailyBudget: n > 0 ? n : undefined };
    }
    case "shared_files":
      return {};
  }
}

/** The fields out of a project's entry in nebula's settings; anything else
 *  there (run_command, the TUI's) is left out. */
export function readEntry(raw: unknown): Entry {
  const out: Entry = {};
  if (!raw || typeof raw !== "object") return out;
  for (const f of FIELDS) {
    const v = (raw as Record<string, unknown>)[f];
    if (typeof v === "string" && v.trim()) out[f] = v.trim();
  }
  return out;
}

/** A project's entry from the settings `read_settings` answers, by repo. */
export function entryIn(settings: Record<string, unknown> | null | undefined, repo: string): Entry {
  const projects = settings?.projects;
  return readEntry(projects && typeof projects === "object" ? (projects as Record<string, unknown>)[repo] : null);
}

export interface Reconciled {
  /** Into the card: what the file says now, for each field it changed. */
  patch: Partial<ProjectCard>;
  /** Into the file: field → value ("" removes it), for each the card changed. */
  writes: Partial<Record<Field, string>>;
  /** What the file holds once the writes are done: the next `seen`. */
  seen: Entry;
}

/** The card and the file brought into step. `seen` is the entry as the
 *  desktop last left it (null the first time): a field the file holds
 *  otherwise was changed by someone else (the phone), so the card takes it;
 *  else a field the card holds otherwise was changed here, so the file takes
 *  it. The first time, the file's fields win and the card fills in the rest. */
export function reconcile(card: ProjectCard, entry: Entry, seen: Entry | null): Reconciled {
  const mine = entryOf(card);
  const patch: Partial<ProjectCard> = {};
  const writes: Partial<Record<Field, string>> = {};
  const next: Entry = {};
  for (const f of FIELDS) {
    const file = entry[f] ?? "";
    const here = mine[f] ?? "";
    const changedThere = seen ? file !== (seen[f] ?? "") : file !== "";
    let now = file;
    if (!SHOWN_ONLY.has(f) && changedThere) {
      if (file !== here) Object.assign(patch, cardPatch(f, file));
    } else if (here !== file) {
      writes[f] = here;
      now = here;
    }
    if (now) next[f] = now;
  }
  // Main checkout picked elsewhere starts at one task at a time, as withPolicy does.
  if (patch.policy && patch.concurrency === undefined && !entry.tasks_at_once) patch.concurrency = 1;
  return { patch, writes, seen: next };
}
