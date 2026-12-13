// What each thread waited on, kept on the phone between launches
// (Decisions round 1), so the tab shows its cards the moment a machine's
// threads are in, rather than after reading each one again over the link,
// one at a time. A thread is trusted from here only while its status and
// when it changed are what they were when it was read; anything else is
// read as before. Free of React Native, so its tests run under Node.
import type { Waiting } from "@shared/nebula/waiting";

export const FOUND_KEY = "observatory.decisions.found.v1";
/** Threads kept: more than any list of decisions. */
export const FOUND_MAX = 200;

/** What a thread waited on, read at this status. The agent isn't kept: the
 *  machine's own, current one goes with it. */
export interface Found {
  at: number;
  status: string;
  got: Waiting | null;
}

type Stored = [key: string, at: number, status: string, got: Omit<Waiting, "agent"> | null];

/** For storage: the newest `max`, each without its agent. */
export function packFound(found: ReadonlyMap<string, Found>, max = FOUND_MAX): string {
  const rows: Stored[] = [...found]
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, max)
    .map(([k, f]) => {
      if (!f.got) return [k, f.at, f.status, null];
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { agent, ...rest } = f.got;
      return [k, f.at, f.status, rest];
    });
  return JSON.stringify(rows);
}

/** Read back; nothing from something unreadable. A waiting read back has
 *  no agent until its thread's row gives it one (decisionsAcross does). */
export function unpackFound(raw: string | null | undefined): Map<string, Found> {
  const out = new Map<string, Found>();
  try {
    const rows: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
      if (!Array.isArray(r) || typeof r[0] !== "string" || typeof r[1] !== "number" || typeof r[2] !== "string") continue;
      const got = r[3] && typeof r[3] === "object" && typeof r[3].n === "number" ? (r[3] as Waiting) : null;
      out.set(r[0], { at: r[1], status: r[2], got });
    }
  } catch {
    // Unreadable: read every thread afresh.
  }
  return out;
}
