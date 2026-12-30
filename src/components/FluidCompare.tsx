// "Compare these two", asked in the chat or from the board. It says which two
// it took and why, over the reply box. One that isn't on the board is outlined
// in the nearest free space until you add it; one that is stays where it lies.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { asksToCompare, canCompare, candidates, which, type Candidate } from "../nebula/comparison";
import { edgeOf, settle, type Board, type Point } from "../nebula/openBoard";
import type { Work } from "../nebula/fluidWork";
import { openHere } from "../nebula/browser";
import { useAppState } from "../nebula/store";
import type { Feed } from "./FluidStage";
import type { SpaceItem, useBoard } from "./FluidSpace";
import type { Held } from "./fluidHeld";
import { sizeOf, WorkCard } from "./FluidSpaceCards";
import { FOOT, type Preview } from "./FluidPreviews";
import { useChatPlace } from "./fluidBar";
import { remember } from "./useSpaceItems";
import "./fluidCompare.css";

interface Side { key: string; on?: string; held: Held }
interface Pair {
  sides: [Side, Side];
  why: [string, string];
  /** Where the ones that aren't on the board are outlined, by key. */
  spots: Record<string, Point>;
  /** There was no room for them in view. */
  out: boolean;
}
interface State {
  picked: string[];
  pair?: Pair;
  ask?: { options: Side[]; chosen: string[]; say: string };
  none?: string;
  done?: { say: string; undo: () => void };
}
/** By board, so going to another workspace and back finds it as it was. */
const kept = new Map<string, State>();
const GAP = 34;
const LETTERS = ["A", "B"];

interface Args {
  feed: Feed;
  scope: string;
  uid: string;
  works: Work[];
  /** What's on the board, by its key there. */
  pieces: Map<string, Held>;
  space: ReturnType<typeof useBoard>;
}

export function useComparison({ feed, scope, uid, works, pieces, space }: Args) {
  const { agent, entries, where } = feed;
  const { board, change, view, shape } = space;
  const s = useAppState();
  const [state, put] = useState<State>(() => kept.get(scope) ?? { picked: [] });
  const [looking, look] = useState<[string, string]>();
  const set = (next: State) => (kept.set(scope, next), put(next));
  const { pair, ask, none, done, picked } = state;
  const lies = (x: Side, b: Board = board) => (b.at[x.key] ? x.key : x.on && b.at[x.on] ? x.on : undefined);
  const sideOf = (c: Candidate): Side => ({ key: c.key, on: c.on, held: pieces.get(c.key) ?? { work: c.work, owner: agent.id, uid, where, key: uid + "/" + c.work.id } });
  const onBoard = (key: string): Candidate[] => { const h = pieces.get(key); return h ? [{ key, work: h.work, on: key }] : []; };

  function compare(sides: [Side, Side], why: [string, string]) {
    const coming = sides.filter((x) => !lies(x));
    const there = sides.map((x) => lies(x)).find(Boolean);
    const v = view.current ?? undefined;
    const wants = coming.map((x) => { const { w, h } = sizeOf(x.held.work); return { key: x.key, w, h: h + FOOT }; });
    const by = there ? board.at[there] : undefined;
    const near = by && wants.length ? { x: by.x + by.w + GAP + wants[0].w / 2, y: by.y + wants[0].h / 2 } : v && { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    const spots: Pair["spots"] = {};
    let out = false;
    if (wants.length) {
      // Two take one spot between them, so they lie beside each other.
      const both = { key: "", w: wants.reduce((n, x) => n + x.w + GAP, -GAP), h: Math.max(...wants.map((x) => x.h)) };
      const spot = settle({ ...board, away: [] }, [both], near, v, shape.current).at[""];
      let x = spot.x;
      for (const want of wants) {
        spots[want.key] = { x, y: spot.y };
        out ||= !!v && !!edgeOf({ ...want, x, y: spot.y }, v);
        x += want.w + GAP;
      }
    }
    if (!coming.length) link(sides);
    set({ picked: [], pair: { sides, why, spots, out } });
  }
  /** Two that both lie on the board, to find again from either. */
  function link(sides: Side[], extra?: (b: Board) => Board) {
    change((was) => {
      const b = extra ? extra(was) : was;
      const [p, q] = sides.map((x) => lies(x, b));
      if (!p || !q || p === q || b.pairs?.some((l) => l.includes(p) && l.includes(q))) return b;
      return { ...b, pairs: [...(b.pairs ?? []), [p, q] as [string, string]].slice(-12) };
    });
  }
  function begin(chosen = picked) {
    const got = which(candidates(works, board, uid), chosen.flatMap(onBoard));
    if ("none" in got) return set({ picked: chosen, none: got.none });
    if ("ask" in got) return set({ picked: [], ask: { options: got.ask.map(sideOf), chosen: got.start, say: got.say } });
    compare([sideOf(got.pair[0]), sideOf(got.pair[1])], got.why);
  }
  function choose(key: string) {
    if (!ask) return;
    const chosen = ask.chosen.includes(key) ? ask.chosen.filter((k) => k !== key) : [...ask.chosen, key];
    if (chosen.length < 2) return set({ ...state, ask: { ...ask, chosen } });
    const [a, b] = ask.options.filter((o) => chosen.includes(o.key));
    compare([a, b], ["You picked this", "You picked this"]);
  }
  function add(keys: string[]) {
    if (!pair) return;
    const coming = pair.sides.filter((x) => keys.includes(x.key) && pair.spots[x.key]);
    for (const x of coming) remember(scope, x.key, x.held);
    const before = board.pairs;
    link(pair.sides, (b) => coming.reduce((to, x) => {
      const { w, h } = sizeOf(x.held.work), spot = pair.spots[x.key];
      // Where it was outlined, or as near as there's room now.
      return settle(to, [{ key: x.key, w, h }], { x: spot.x + w / 2, y: spot.y + h / 2 }, undefined, shape.current);
    }, b));
    const spots = Object.fromEntries(Object.entries(pair.spots).filter(([k]) => !keys.includes(k)));
    set({ picked: [], pair: { ...pair, spots }, done: {
      say: coming.length > 1 ? "Added both" : "Added " + coming[0]?.held.work.title,
      undo: () => {
        // Only these leave: what you've moved since stays moved.
        change((b) => ({ ...b, pairs: before, at: Object.fromEntries(Object.entries(b.at).filter(([k]) => !coming.some((x) => x.key === k))) }));
        set({ picked: [], pair });
      },
    } });
  }
  function dismiss(keys: string[]) {
    if (!pair) return;
    const spots = Object.fromEntries(Object.entries(pair.spots).filter(([k]) => !keys.includes(k)));
    const left = Object.keys(spots).length > 0;
    look(undefined);
    set({ picked: [], pair: left ? { ...pair, spots } : undefined, done: { say: keys.length > 1 ? "Dismissed both" : "Dismissed", undo: () => set({ picked: [], pair }) } });
  }

  // Asked in the chat: your message goes to the thread too, as you wrote it.
  const said = [...entries].reverse().find((e) => e.kind === "you");
  const heard = useRef<{ uid: string; n: number }>(undefined);
  useEffect(() => {
    if (!entries.length) return;
    const n = said?.n ?? -1;
    // What was said before this chat was opened isn't asked again.
    const news = heard.current?.uid === uid && n > heard.current.n;
    heard.current = { uid, n };
    if (news && asksToCompare(said!.text)) begin();
  }, [entries, uid]);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => set({ ...state, done: undefined, pair: pair && Object.keys(pair.spots).length ? pair : undefined }), 9000);
    return () => clearTimeout(t);
  }, [done]);

  const card = (x: Side) => <WorkCard w={x.held.work} from={x.held.owner} root={x.held.where.root ?? ""} />;
  const nameOf = (key: string) => pieces.get(key)?.work.title;
  const previews: Preview[] = !pair ? [] : pair.sides.flatMap((x, i) => {
    const spot = pair.spots[x.key];
    if (!spot || board.at[x.key]) return [];
    const { w, h } = sizeOf(x.held.work);
    return [{ key: x.key, letter: LETTERS[i], title: x.held.work.title, why: pair.why[i], box: { ...spot, w, h: h + FOOT }, body: card(x),
      add: () => add([x.key]), dismiss: () => dismiss([x.key]), move: (to) => set({ ...state, pair: { ...pair, spots: { ...pair.spots, [x.key]: to } } }) }];
  });
  const waiting = previews.map((p) => p.key);

  /** Each thing on the board with its Compare, and a way back to its pair. */
  const dress = (items: SpaceItem[]): SpaceItem[] => items.map((i) => {
    const h = pieces.get(i.key);
    if (!h || !canCompare(h.work)) return i;
    const other = [...(board.pairs ?? [])].reverse().find((l) => l[1] === i.key && l.every((k) => board.at[k] && pieces.has(k)))?.[0];
    const on = picked.includes(i.key);
    return { ...i,
      pick: { on, toggle: () => {
        const next = on ? picked.filter((k) => k !== i.key) : [...picked, i.key];
        if (next.length === 2) begin(next);
        else set({ picked: next });
      } },
      beside: other ? { title: nameOf(other)!, open: () => look([other, i.key]) } : undefined };
  });

  const letters = pair?.sides.map((x, i) => ({ x, letter: LETTERS[i], why: pair.why[i], there: !!lies(x) }));
  const words: ReactNode = ask ? <>
    <p>{ask.say} Nothing on your board has changed.</p>
    <div className="fc-options">{ask.options.map((o) => (
      <button type="button" key={o.key} aria-pressed={ask.chosen.includes(o.key)} onClick={() => choose(o.key)}>
        <span className="fc-thumb" aria-hidden="true">{card(o)}</span>
        <span className="fc-words"><strong>{o.held.work.title}</strong><small>{lies(o) ? "On your board" : "Not on your board"}</small></span>
      </button>
    ))}</div>
    <span className="fc-acts"><button type="button" onClick={() => set({ picked: [] })}>Never mind</button></span>
  </> : none ? <><p>{none}</p><span className="fc-acts"><button type="button" onClick={() => set({ picked })}>Close</button></span></> : letters && pair && (waiting.length || !done) ? <>
    {letters.map((l) => <p key={l.letter}><b className="fc-letter">{l.letter}</b> <strong>{l.x.held.work.title}</strong> · {l.why}{l.there && ". On your board, and stays put"}</p>)}
    {!!waiting.length && pair.out && <p>There's no room in view, so {waiting.length > 1 ? "they're" : "it's"} just outside it. The marker at the edge takes you there.</p>}
    <span className="fc-acts">
      {!!waiting.length && <button type="button" className="fc-do" onClick={() => add(waiting)}>{waiting.length > 1 ? "Add both" : "Add " + previews[0].letter}</button>}
      <button type="button" className={waiting.length ? undefined : "fc-do"} onClick={() => look([pair.sides[0].key, pair.sides[1].key])}>See side by side</button>
      <button type="button" onClick={() => (waiting.length ? dismiss(waiting) : set({ picked: [] }))}>{waiting.length ? "Dismiss" : "Done"}</button>
    </span>
  </> : null;
  const status = done && <span className="fc-done" role="status">{done.say} <button type="button" onClick={done.undo}>Undo</button></span>;

  const find = (key: string, i: number): Side | undefined => pair?.sides.find((x) => x.key === key) ?? (pieces.has(key) ? { key, on: key, held: pieces.get(key)! } : pair?.sides[i]);
  const two = looking?.map(find);
  const larger = two?.every(Boolean) && (
    <Larger close={() => look(undefined)} sides={(two as Side[]).map((x, i) => ({
      letter: LETTERS[i], title: x.held.work.title, body: card(x), from: s.agents[x.held.owner]?.name ?? "A thread that's gone",
      why: pair?.sides.includes(x) ? pair.why[pair.sides.indexOf(x)] : undefined, there: !!lies(x),
      add: waiting.includes(x.key) ? () => add([x.key]) : undefined, dismiss: () => dismiss([x.key]),
      open: x.held.work.url ? () => (look(undefined), openHere(x.held.work.url!, x.held.owner)) : undefined,
    }))} both={waiting.length > 1 ? () => add(waiting) : undefined} />
  );
  return { previews, dress, looking: !!larger, larger, begin: () => begin(), picked: picked.length, says: (words || status) && <Says>{words}{status}</Says> };
}

/** Over the reply box, where you asked. */
function Says({ children }: { children: ReactNode }) {
  const place = useChatPlace();
  const box = <section className="fc-says" aria-label="Comparison">{children}</section>;
  return place ? createPortal(box, place) : box;
}

interface Shown { letter: string; title: string; why?: string; from: string; there: boolean; body: ReactNode; add?: () => void; dismiss: () => void; open?: () => void }
/** Both, large, over the board, which stays as it is under it. Looking adds nothing. */
function Larger({ sides, both, close }: { sides: Shown[]; both?: () => void; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    back.current?.focus({ preventScroll: true });
    return () => { if (!document.activeElement || document.activeElement === document.body) from?.focus?.({ preventScroll: true }); };
  }, []);
  return (
    <div className="fs-front fc-larger" ref={box} role="dialog" aria-label="Side by side" onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }}>
      <div className="fs-label">
        <strong>Side by side</strong>
        {both && <button type="button" onClick={both}>Add both</button>}
        <button type="button" ref={back} title="The board is as you left it (Esc)" onClick={close}>Back to the board</button>
      </div>
      <div className="fc-sides">{sides.map((x) => (
        <section key={x.letter} aria-label={x.letter + ": " + x.title}>
          <header><b className="fc-letter">{x.letter}</b><strong title={x.title}>{x.title}</strong></header>
          <div className="fc-large">{x.body}</div>
          <footer>
            <small>{[x.why, "From " + x.from].filter(Boolean).join(" · ")}</small>
            <span>
              {x.open && <button type="button" onClick={x.open}>Open here</button>}
              {x.add ? <><button type="button" className="fc-do" onClick={x.add}>Add</button><button type="button" onClick={x.dismiss}>Dismiss</button></> : <small>{x.there ? "On your board" : "Not on your board"}</small>}
            </span>
          </footer>
        </section>
      ))}</div>
    </div>
  );
}
