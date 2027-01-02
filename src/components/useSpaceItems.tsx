// What's on a workspace's open board: its threads and plan, what you kept,
// and what its chats have made. The open chat brings new things; those of the
// others stay as last read, and a plan or list keeps up with its own thread.
import { useLayoutEffect, useState, type ReactNode } from "react";
import { arriving, keptKey, keyOn, keysOf, settle, siteKey, speaksOf, threadKey, type Board, type Size, type Want } from "../nebula/openBoard";
import { workTitle, type Work } from "../nebula/fluidWork";
import { withoutAdded } from "../nebula/addedLines";
import { itemKey, itemLabel, type WorkspaceItem } from "../nebula/workspaceItems";
import { openItem } from "../nebula/workspaceDock";
import { leadOf } from "../nebula/workspaceLead";
import { standingNow } from "../nebula/standingNow";
import { useAppState } from "../nebula/store";
import type { Workspace } from "../nebula/workspaces";
import type { Feed } from "./FluidStage";
import type { SpaceItem, useBoard } from "./FluidSpace";
import { HeldUpdates, type Held } from "./fluidHeld";
import { listSize, NotesCard, OBJECT, ObjectCard, ListCard, sizeOf, THREAD, ThreadCard, WorkCard } from "./FluidSpaceCards";

/** Seen this session, by workspace: the chats that aren't open made these. */
const known = new Map<string, Map<string, Held>>();

/** One added from a comparison, whose thread mightn't be the one open. */
export function remember(scope: string, key: string, held: Held) {
  known.set(scope, (known.get(scope) ?? new Map<string, Held>()).set(key, held));
}

/** The turns of `uid`'s things on the board, to be read however old they are. */
export const turnsOn = (board: Board, uid: string) =>
  Object.keys(board.at).flatMap((k) => (k.startsWith(uid + "/") ? k.slice(uid.length + 1).match(/^[a-z]+-(\d+)/)?.[1] ?? [] : [])).map(Number);

interface Args {
  feed: Feed;
  ws: Workspace | undefined;
  scope: string;
  uid: string;
  works: Work[];
  servers: Work[];
  visitors: string[];
  note: string;
  /** A page or file that's open but set aside. */
  aside: { title: string; open: () => void } | undefined;
  space: ReturnType<typeof useBoard>;
  show: (w: Work) => void;
  showHeld: (h: Held) => void;
  thread: (id: string) => void;
  before: () => void;
}
interface Standing extends Omit<SpaceItem, "flag"> { size: Size; flag?: SpaceItem["flag"] }

export function useSpaceItems({ feed, ws, scope, uid, works, servers, visitors, note, aside, space, show, showHeld, thread, before }: Args) {
  const s = useAppState();
  const { agent, entries, root, where, draft } = feed;
  const { board, change, view, shape } = space;
  // A badge belongs to the turn that brought the item, including when the
  // message and its reply arrive in one read. A draft doesn't start a turn.
  const [fresh, news] = useState<ReadonlyMap<string, string>>(new Map());
  const [, tell] = useState(0);
  const said = [...entries].reverse().find((e) => e.kind === "you");
  const turn = uid + "/" + (said?.n ?? -1);
  const talk = draft + "\n" + withoutAdded(said?.text ?? "");
  const lit = (title: string) => speaksOf(talk, title);
  const lead = ws && leadOf(s, ws)?.id;
  const standing: Standing[] = [];
  const add = (key: string, kind: string, title: string, size: Size, body: ReactNode, open: () => void, loose = true) =>
    standing.push({ key, kind, title, size, body, open, loose, lit: lit(title) });
  if (ws?.plan.length)
    add("plan", "Plan", ws.name + " plan", listSize(ws.plan.length),
      <ListCard title={ws.name} from="Workspace plan" steps={ws.plan.map((t) => ({ content: t.text, status: t.done ? "completed" : "pending" }))} />,
      () => show({ id: "workspace", title: ws.name, kind: "workspace" }), false);
  if (ws || visitors.length)
    for (const id of new Set([...(lead ? [lead] : []), ...(ws?.threads ?? []), agent.id, ...visitors])) {
      const a = s.agents[id];
      if (!a || a.archived) continue;
      add(threadKey(id), "Thread", a.name, THREAD, <ThreadCard agent={a} here={id === agent.id} lead={id === lead} />, () => thread(id));
      if (id !== agent.id && standingNow(a) === "needs") standing.at(-1)!.flag = "needs";
    }
  for (const i of ws?.items ?? []) {
    const item: WorkspaceItem = i;
    add(item.kind === "site" ? siteKey(item.url) : keptKey(itemKey(item)), "Kept", itemLabel(item), OBJECT,
      <ObjectCard name={itemLabel(item)} line={item.kind === "site" ? "Website" : "File"} item={item} />, () => { before(); void openItem(ws!.id, agent.id, item); });
  }
  for (const w of servers) add(siteKey(w.url!), "Website", w.title, OBJECT, <WorkCard w={w} from={agent.id} root={root} by="Running" />, () => show(w));
  if (note.trim()) add("notes", "Draft", "Notes", { w: 250, h: 180 }, <NotesCard note={note} />, () => show({ id: "notes", kind: "notes", title: "Working notes" }), false);
  if (aside) add("preview", "Preview", aside.title, OBJECT, <ObjectCard name={aside.title} line="Open preview" art="Website" />, aside.open);

  const mine = new Map<string, Work>();
  for (const w of works) {
    const key = keyOn(board, w, uid);
    if (key && !mine.has(key)) mine.set(key, w);
  }
  const shown = new Map<string, SpaceItem>();
  const loose = (w: Work) => sizeOf(w) === OBJECT;
  for (const i of standing) shown.set(i.key, i);
  for (const [key, w] of mine)
    if (!shown.has(key)) shown.set(key, { key, kind: workTitle(w), title: w.title, loose: loose(w), flag: fresh.get(key) === turn ? "new" : undefined, lit: lit(w.title), open: () => show(w),
      body: <WorkCard w={w} from={agent.id} root={root} final={agent.archived} /> });
  const follow: Held[] = [];
  for (const [key, h] of known.get(scope) ?? []) {
    const owner = s.agents[h.owner];
    if (shown.has(key) || !board.at[key] || !owner || h.uid === uid) continue;
    shown.set(key, { key, kind: workTitle(h.work), title: h.work.title, loose: loose(h.work), lit: lit(h.work.title), open: () => showHeld(h),
      body: <WorkCard w={h.work} from={h.owner} root={h.where.root ?? root} by={owner.name} final={owner.archived} /> });
    if (follow.length < 4) follow.push(h);
  }

  const last = entries.at(-1)?.n ?? -1;
  const busy = agent.status === "running";
  useLayoutEffect(() => {
    const spots = known.get(scope) ?? new Map<string, Held>();
    known.set(scope, spots);
    for (const [key, work] of mine) spots.set(key, { work, owner: agent.id, uid, where, key: uid + "/" + work.id });
    const { picks, seen } = arriving(board, works, uid, last, busy);
    const wants: Want[] = standing.filter((i) => !board.at[i.key] && !board.away.includes(i.key)).map((i) => ({ key: i.key, ...i.size }));
    // What the chat made goes in the middle, the first time.
    const made = picks.map((w) => ({ key: keysOf(w, uid)[0], ...sizeOf(w) }));
    const first = !board.first && entries.length > 0;
    if (!wants.length && !made.length && !first && seen === (board.seen[uid] ?? -1)) return;
    const v = board.first || board.cam ? view.current ?? undefined : undefined;
    change((b) => {
      const next = settle(b, board.first ? [...made, ...wants] : [...made.slice(0, 1), ...wants, ...made.slice(1)], v ? { x: v.x + v.w / 2, y: v.y + v.h / 2 } : b.cam, v, shape.current);
      return { ...next, seen: seen < 0 ? b.seen : { ...b.seen, [uid]: seen }, first: b.first ?? (entries.length ? Object.keys(next.at) : undefined) };
    });
    if (board.first && made.length) news((f) => {
      const next = new Map([...f].filter(([key]) => board.at[key]));
      for (const [i, m] of made.entries()) if (picks[i].source!.n > (said?.n ?? -1)) next.set(m.key, turn);
      return next;
    });
  });

  /** Onto the board where there's room, lit if you asked for it there. */
  function put(w: Work, asked = false) {
    const key = keyOn(board, w, uid) ?? keysOf(w, uid)[0];
    const v = view.current ?? undefined;
    change((b) => settle(b, [{ key, ...sizeOf(w) }], v && { x: v.x + v.w / 2, y: v.y + v.h / 2 }, v));
    if (asked) news((f) => new Map(f).set(key, turn));
  }
  function noticed(key: string) {
    if (fresh.has(key)) news((f) => new Map([...f].filter(([k]) => k !== key)));
  }
  const keepUp = follow.map((h) => (
    <HeldUpdates key={h.key} held={h} update={(work) => {
      const spots = known.get(scope)!;
      for (const [key, was] of spots) if (was.key === h.key) spots.set(key, { ...was, work, key: h.uid + "/" + work.id });
      tell((n) => n + 1);
    }} />
  ));
  /** What was made in a chat, of all that's on the board. */
  const pieces = new Map([...(known.get(scope) ?? [])].filter(([key]) => shown.has(key)));
  for (const [key, work] of mine) if (shown.has(key)) pieces.set(key, { work, owner: agent.id, uid, where, key: uid + "/" + work.id });
  return { items: [...shown.values()], noticed, put, keepUp, pieces };
}
