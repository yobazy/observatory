// Home's tasks that haven't started, as the phone keeps them for when iOS
// closes the app: each with where it was going, so two never come back as
// one. One held or waiting for its machine goes on from there; one that was
// being started may be running, so it's yours to look for.
import type { Out } from "@shared/nebula/homeOut";
import type { HomeHow } from "./homeDesk";

export type Row = Omit<Out<HomeHow>, "id" | "open" | "thread">;

/** Longer ago than this, a task doesn't start by itself any more. */
const FRESH_MS = 24 * 3600_000;

export const rowsToKeep = (list: readonly Out<HomeHow>[]): Row[] =>
  list.filter((o) => o.state !== "started").map(({ text, where, how, state, note, maybe, waits, since }) => ({ text, where, how, state, note, maybe, waits, since }));

const isRow = (r: unknown): r is Row => {
  const o = r as Partial<Row> | null;
  return !!o && typeof o.text === "string" && !!o.text.trim() && typeof o.where === "string" && typeof o.how?.at?.hostId === "string" && typeof o.how.text === "string" && ["held", "starting", "failed"].includes(o.state as string);
};

/** What was kept, as the rows it comes back as. */
export function rowsBack(raw: string | null, now: number): Row[] {
  let rows: unknown;
  try {
    rows = (JSON.parse(raw ?? "{}") as { rows?: unknown } | null)?.rows;
  } catch {
    return [];
  }
  return (Array.isArray(rows) ? rows.filter(isRow) : []).map((r) => {
    if (r.state === "failed") return { ...r, waits: undefined };
    if (r.state === "starting" && !r.waits) return { ...r, state: "failed", maybe: true, note: "The app closed as it was starting. Look for it before you start it again." };
    if (now - (r.since ?? 0) > FRESH_MS) return { ...r, state: "failed", waits: undefined, note: "it waited more than a day." };
    return { ...r, state: "held", waits: undefined };
  });
}
