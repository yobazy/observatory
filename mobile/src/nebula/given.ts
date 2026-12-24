// Whose news each thread's is, on the phone (S194): what a thread another
// agent or a lead started finishes with goes to that one, and isn't on the
// phone's lists, counts or badge. The desktop's rule (toParent.ts), over
// every paired machine at once, by what each says of who started its threads
// (`thread_origins`). For a machine too old to say, only what
// answered another agent is left out. Free of React Native's views; conns.ts's sockets and decisions.ts's reads are handed in.
import { givenToParents, joined, NOTHING_GIVEN, OriginsToAsk, readOrigins, TurnsBegan, type Given, type Origins } from "@shared/nebula/toParent";
import type { Agent } from "@shared/nebula/types";
import { getApp, online, setApp, subscribe } from "./store";

export interface GivenDeps {
  /** Ask a machine. */
  ask(hostId: string, cmd: string, args: Record<string, unknown>): Promise<unknown>;
  /** What a thread's latest reply asks is still open, as far as it's read. */
  asks(hostId: string, a: Agent): boolean;
  onReplies(f: () => void): () => void;
}

const SETTLE_MS = 300;
const RETRY_MS = 60_000;

const same = (a: Given, b: Given | undefined) => !!b && a.size === b.size && [...a].every(([id, g]) => b.get(id) === g);

/** Keep it up to date; stops with the answer. */
export function watchGiven(d: GivenDeps): () => void {
  const from = new Map<string, Origins>();
  const toAsk = new Map<string, OriginsToAsk>();
  const later = new Map<string, number>();
  const turns = new TurnsBegan();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let soon: ReturnType<typeof setTimeout> | null = null;
  let over = false;

  const work = () => {
    const s = getApp();
    const worlds = s.hosts.map((h) => ({ id: h.id, world: s.live[h.id]?.world })).filter((m) => m.world?.loaded);
    const at = new Map(worlds.flatMap((m) => Object.keys(m.world.agents).map((id): [string, string] => [id, m.id])));
    const agents = worlds.flatMap((m) => Object.values(m.world.agents));
    turns.look(agents, new Map(Object.values(s.given).flatMap((g) => [...g])));
    const { given, next } = givenToParents(agents, {
      worktrees: Object.assign({}, ...worlds.map((m) => m.world.worktrees)),
      origins: joined([...from.values()]),
      asks: (id) => {
        const host = at.get(id)!;
        return d.asks(host, s.live[host].world.agents[id]);
      },
      began: (id) => turns.read.get(id),
      now: Date.now(),
    });
    const by = Object.fromEntries(
      worlds.map((m) => {
        const mine: Given = new Map([...given].filter(([id]) => at.get(id) === m.id));
        const had = s.given[m.id];
        return [m.id, same(mine, had) ? had : mine.size ? mine : NOTHING_GIVEN];
      }),
    );
    const ids = Object.keys(by);
    if (ids.length !== Object.keys(s.given).length || ids.some((id) => by[id] !== s.given[id])) setApp({ given: by });
    if (timer) clearTimeout(timer);
    timer = next === null ? null : setTimeout(work, Math.max(1_000, next - Date.now()));
  };

  const ask = () => {
    const s = getApp();
    for (const h of s.hosts) {
      const world = s.live[h.id]?.world;
      if (!world?.loaded || !online(s, h.id) || (later.get(h.id) ?? 0) > Date.now()) continue;
      const mine = toAsk.get(h.id) ?? new OriginsToAsk();
      toAsk.set(h.id, mine);
      const due = mine.due(Object.values(world.agents));
      if (!due.length) continue;
      void d.ask(h.id, "thread_origins", { threads: due }).then(
        (raw) => {
          if (over) return;
          from.set(h.id, { ...from.get(h.id), ...readOrigins(raw) });
          work();
        },
        () => {
          mine.again();
          later.set(h.id, Date.now() + RETRY_MS);
        },
      );
    }
  };

  let live: unknown = null;
  const changed = () => {
    const s = getApp();
    if (s.live === live) return;
    live = s.live;
    work();
    soon ??= setTimeout(() => {
      soon = null;
      ask();
    }, SETTLE_MS);
  };
  const offs = [subscribe(changed), d.onReplies(work)];
  changed();
  return () => {
    over = true;
    offs.forEach((off) => off());
    if (timer) clearTimeout(timer);
    if (soon) clearTimeout(soon);
  };
}
