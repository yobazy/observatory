// Where each machine's projects were cloned from (S76), asked once per
// project and kept, so the sidebar can tell one project on two machines: the
// origin's URL as its config has it (`git_origin`), and GitHub's owner/repo
// when gh knows it and the URL doesn't say (`gh_repo_slug`), as the phone
// asks (mobile/src/nebula/fleet.ts). This Mac answers through its own
// commands, another machine over its socket. Kept in localStorage, only for
// machines still paired. Free of Tauri, so its tests run under Node.
import { githubSlug, hostOfKey, originKey, type Origin } from "../projectGroups.ts";

export const ORIGINS_KEY = "observatory.fleet.origins";

/** The part of localStorage this uses. */
export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Ask one machine a command (`git_origin`, `gh_repo_slug`). */
export type Ask = (hostId: string, cmd: string, args: Record<string, unknown>) => Promise<string | null>;

export function readOrigins(raw: string | null): Record<string, Origin> {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Origin>) : {};
  } catch {
    return {};
  }
}

const unsupported = (e: unknown) => /not available on the web/.test(e instanceof Error ? e.message : String(e));

export class Origins {
  private known: Record<string, Origin>;
  private asking = new Set<string>();
  private listeners = new Set<() => void>();
  private store: Storage | null;
  private ask: Ask;

  constructor(ask: Ask, store: Storage | null) {
    this.ask = ask;
    this.store = store;
    let raw: string | null = null;
    try {
      raw = store?.getItem(ORIGINS_KEY) ?? null;
    } catch {
      // Unreadable: asked again.
    }
    this.known = readOrigins(raw);
  }

  get(): Record<string, Origin> {
    return this.known;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Ask for each project not known yet, on the machines reached now. */
  want(machines: { hostId: string; online: boolean; world: { projects: Record<string, { id: string; repo_path: string }> } }[]) {
    for (const m of machines) {
      if (!m.online) continue;
      for (const p of Object.values(m.world.projects)) void this.one(m.hostId, p.id, p.repo_path);
    }
  }

  /** Forget the machines no longer paired (`keep`: the host ids that are). */
  keepOnly(keep: Set<string>) {
    const kept = Object.fromEntries(Object.entries(this.known).filter(([k]) => keep.has(hostOfKey(k))));
    if (Object.keys(kept).length === Object.keys(this.known).length) return;
    this.known = kept;
    this.save();
    this.listeners.forEach((l) => l());
  }

  private save() {
    try {
      this.store?.setItem(ORIGINS_KEY, JSON.stringify(this.known));
    } catch {
      // Remembering it is a nicety: asked again next time.
    }
  }

  private async one(hostId: string, projectId: string, path: string) {
    const key = originKey(hostId, projectId);
    if (this.asking.has(key) || this.known[key]) return;
    this.asking.add(key);
    try {
      let url: string | null = null;
      let old = false;
      try {
        url = await this.ask(hostId, "git_origin", { path });
      } catch (e) {
        if (!unsupported(e)) throw e;
        old = true;
      }
      const slug = (old || url) && !(url && githubSlug(url)) ? await this.ask(hostId, "gh_repo_slug", { path }) : null;
      this.known = { ...this.known, [key]: { url: url ?? null, slug: slug ?? null } };
      // An older server's blank is kept only until the app starts again.
      if (!old || slug) this.save();
      this.listeners.forEach((l) => l());
    } catch {
      // The machine went away mid-ask: asked again when it's back.
    } finally {
      this.asking.delete(key);
    }
  }
}
