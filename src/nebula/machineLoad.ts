// What a machine has left, and whether one more thread fits on it (S152).
// load/mod.rs reads the numbers; these are the rules and the words. What's
// rationed is what runs out: memory, with the swap behind it, and disk. The
// number of threads is only a backstop, and goes by the machine's size. Pure,
// so the tests run under Node; machineLoadWatch.ts keeps the readings.
import type { HubLink } from "./remote";

/** load/mod.rs `Load`. */
export interface MachineLoad {
  cpus: number;
  gpu_free?: number | null;
  /** How busy the cores are together (load/cpu.rs): `used` from 0 to 1, and
   *  `load`, what's running or waiting for one. Older servers don't say. */
  cpu?: { used: number; load: number } | null;
  memory: { total: number; available: number; swap_total: number; swap_free: number } | null;
  /** One per folder asked about, less any that couldn't be read. */
  disks: { path: string; total: number; free: number }[];
  heavy: { running: HeavyStep[]; waiting: HeavyStep[] };
}

/** A full build or the like that has a turn, or waits for one (load/turns.rs). */
export interface HeavyStep {
  pid: number;
  what: string;
  place: string;
  since: number;
}

export const GB = 1024 ** 3;
/** What a thread grows to: its CLI, and what it runs while it works. */
export const THREAD_BYTES = GB;
/** How long a thread takes to get there, so that long it's counted on top. */
export const GROWING_MS = 60_000;
/** Threads at once on a machine whose size isn't known. */
export const UNKNOWN_LIMIT = 4;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Under this much available, memory is low. Twice as much with the swap 90%
 *  full: nothing more can be pushed out, so a spike ends in a killed
 *  process. heavy_cli.rs has the same rule; the tests of both use the same
 *  machines. */
export function memoryFloor(m: NonNullable<MachineLoad["memory"]>): number {
  // A quarter at most, or a small machine would always be low.
  const floor = Math.min(clamp(m.total / 10, 1.5 * GB, 4 * GB), m.total / 4);
  return m.swap_total > 0 && m.swap_free < m.swap_total / 10 ? floor * 2 : floor;
}

/** Older than this, a reading says nothing about now. */
export const STALE_MS = 2 * 60_000;

/** Remember actual pressure across missed polls, never infer it from a timeout. */
export function pressureAt(previous: number | undefined, load: MachineLoad | null, now: number): number | undefined {
  if (!load) return previous;
  const m = load.memory;
  return m && m.available < memoryFloor(m) ? now : undefined;
}

type Link = Pick<HubLink, "url" | "state">;

/** Whether a machine out of reach was low on memory when it went. Decided
 *  once, as its connection drops, by a low reading (`lowAt`) recent then; that
 *  answer (`before`) holds however long it's gone and through each Retry,
 *  until it's back. */
export function lowWhenLost(was: Link | undefined, link: Link | undefined, before: boolean, lowAt: number | undefined, now: number): boolean {
  if (!was || !link || link.state === "connected" || was.url !== link.url) return false;
  if (was.state !== "connected") return before;
  return lowAt !== undefined && now - lowAt < STALE_MS;
}

/** Under this much free, a disk is low. */
export const diskFloor = (total: number): number => clamp(total / 25, 5 * GB, 20 * GB);

/** "2 GB", "1.9 GB", "97 GB". */
export function gb(bytes: number): string {
  const n = bytes / GB;
  return `${n < 9.95 ? n.toFixed(1).replace(/\.0$/, "") : Math.round(n)} GB`;
}

const ofTotal = (free: number, total: number) => `${gb(free)} of ${gb(total)} free`;

/** What's short for one more thread in `folder`, with `growing` others
 *  started too lately to show: "memory is low on pc (2 GB of 31 GB free)".
 *  With no thread running there (`idle`), memory holds nothing: none of
 *  them would give any back, and the task would wait for good. */
export function shortage(load: MachineLoad, folder: string | null, growing: number, name: string, idle = false): string | null {
  const m = load.memory;
  if (m && !idle && m.available - growing * THREAD_BYTES < memoryFloor(m)) {
    const others = growing ? `, with ${growing} ${growing === 1 ? "thread" : "threads"} just started` : "";
    return `memory is low on ${name} (${ofTotal(m.available, m.total)}${others})`;
  }
  const d = load.disks.find((x) => x.path === folder);
  if (d && d.free < diskFloor(d.total)) return `disk is low on ${name} (${ofTotal(d.free, d.total)})`;
  return null;
}

/** The setting, when it's a number of threads; null for Automatic. */
export const setLimit = (pref: unknown): number | null =>
  typeof pref === "number" && Number.isFinite(pref) && pref >= 1 ? Math.floor(pref) : null;

/** Threads at once on a machine: what Settings says, else one per core or
 *  per 3 GB of memory, whichever is fewer, between 4 and 12. */
export function threadLimit(pref: unknown, load: MachineLoad | null | undefined): number {
  const set = setLimit(pref);
  if (set !== null) return set;
  if (!load?.memory) return UNKNOWN_LIMIT;
  return clamp(Math.min(load.cpus, Math.floor(load.memory.total / (3 * GB))), 4, 12);
}

/** A machine's memory and disk for its health: each in words, and whether
 *  it's low. Of several disks, the one closest to full. */
export function healthParts(load: MachineLoad): { text: string; low: boolean }[] {
  const out: { text: string; low: boolean }[] = [];
  const m = load.memory;
  if (m) out.push({ text: `Memory ${ofTotal(m.available, m.total)}`, low: m.available < memoryFloor(m) });
  const worst = [...load.disks].sort((a, b) => a.free / diskFloor(a.total) - b.free / diskFloor(b.total))[0];
  if (worst) out.push({ text: `Disk ${ofTotal(worst.free, worst.total)}`, low: worst.free < diskFloor(worst.total) });
  return out;
}

/** One of a machine's meters: how full, and in words. */
export interface Meter {
  id: "cpu" | "memory";
  /** 0 to 1. */
  share: number;
  level: "ok" | "near" | "over";
  /** "45%", and of what: "7.2 of 16 cores". */
  value: string;
  detail: string;
  /** What's wrong, when something is. */
  note?: string;
}

/** A machine's CPU and memory as meters, less any that couldn't be read.
 *  CPU is over with no time left, or little left and half as much again
 *  asking as there are cores. Memory is over where it holds new tasks back. */
export function meters(load: MachineLoad): Meter[] {
  const out: Meter[] = [];
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const { cpu, cpus, memory: m } = load;
  if (cpu) {
    const share = clamp(cpu.used, 0, 1);
    const asking = Math.round(cpu.load);
    const level = share >= 0.95 || (share >= 0.8 && cpu.load >= cpus * 1.5) ? "over" : share >= 0.8 ? "near" : "ok";
    const note = level !== "over" ? undefined : asking > cpus ? `Overloaded: ${asking} processes want its ${cpus} cores` : "Overloaded: every core is busy";
    out.push({ id: "cpu", share, level, value: pct(share), detail: `${(share * cpus).toFixed(1).replace(/\.0$/, "")} of ${cpus} cores`, note });
  }
  if (m && m.total > 0) {
    const used = clamp(m.total - m.available, 0, m.total);
    const floor = memoryFloor(m);
    const level = m.available < floor ? "over" : m.available < floor * 1.5 ? "near" : "ok";
    const note = level === "over" ? "Memory is low: new tasks for this machine wait" : undefined;
    out.push({ id: "memory", share: used / m.total, level, value: pct(used / m.total), detail: `${gb(used)} of ${gb(m.total)}`, note });
  }
  return out;
}

/** "cargo test in lead-desk · 2 waiting"; null with nothing under way. */
export function heavyLine(h: MachineLoad["heavy"]): string | null {
  const parts = [h.running.map((s) => `${s.what} in ${s.place}`).join(", "), h.waiting.length && `${h.waiting.length} waiting`];
  return parts.filter(Boolean).join(" · ") || null;
}

/** The folder a project's worktrees go beside: whose disk they fill. */
export const diskFolder = (repo: string): string => repo.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";
