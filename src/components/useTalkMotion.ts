// The motion of a lead's desk and of the top lead's and the assistant's talk
// (docs/MOTION.md): your message rises out of the box into its place, the
// reply lands where the dots were, and what was there glides over. One pass
// after a change (`version`), all reads before any write, and only of the
// rows near the view, so a long talk costs no more than a short one. What
// moves is nebula/talkMotion.ts's to say.
//
// Rows are the children of the column in the log; a child marked `data-rows`
// stands for its own children. Glides add up (WAAPI, composite), so a second
// change mid-way carries on from where things are.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { dur, ease, reducedMotion } from "../nebula/reducedMotion";
import { justLanded, talkPlan, type Spot, type TalkKind } from "../nebula/talkMotion";
import { placeIn, type Place } from "./useFlip";

type Seen = Spot & { place: Place };
/** Your message on its way up, over the page: the log would clip it. */
type Flier = { row: HTMLElement; copy: HTMLElement; hide: Animation };

/** A reply's questions with what you picked, as they were when you sent it. */
type Answered = { needs: HTMLElement; copy: HTMLElement; /** `top` is in the view. */ place: Place };

const kindOf = (row: HTMLElement): TalkKind => {
  const c = row.classList;
  if (c.contains("is-sending")) return "sending";
  if (c.contains("is-queued")) return "queued";
  if (c.contains("is-me")) return "me";
  if (row.dataset.typing !== undefined) return "typing";
  return c.contains("is-pet") ? "pet" : "other";
};

function rowsOf(col: HTMLElement, out: HTMLElement[] = []): HTMLElement[] {
  for (const el of col.children) {
    if (!(el instanceof HTMLElement) || el.dataset.ghost !== undefined || el.dataset.still !== undefined) continue;
    if (el.dataset.rows !== undefined) rowsOf(el, out);
    else out.push(el);
  }
  return out;
}

/** A copy of something that went, taking no input and read by nobody. */
function copyOf(row: HTMLElement): HTMLElement {
  const copy = row.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll("*")]) for (const a of ["id", "role", "aria-live"]) n.removeAttribute(a);
  copy.dataset.ghost = "";
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  return copy;
}

const at = (copy: HTMLElement, p: Place) =>
  Object.assign(copy.style, { position: "absolute", margin: "0", maxWidth: "none", boxSizing: "border-box", top: `${p.top}px`, left: `${p.left}px`, width: `${p.width}px`, height: `${p.height}px` });

/** An answered question shows your pick a beat longer, then goes up and out. */
function fold(copy: HTMLElement, still: boolean) {
  copy.style.transformOrigin = "top";
  const anim = copy.animate(
    [
      { opacity: 1, transform: "none" },
      { offset: 0.2, opacity: 1, transform: "none", easing: ease("smooth") },
      { offset: 0.7, opacity: 0, transform: still ? "none" : "translateY(-10px) scale(0.97)" },
      { opacity: 0 },
    ],
    { duration: dur("ui"), fill: "forwards" },
  );
  const done = () => copy.remove();
  anim.finished.then(done, done);
}

export function useTalkMotion(
  log: RefObject<HTMLElement | null>,
  { ready, version, pin }: { ready: boolean; version: unknown[]; /** Follows the talk's end; told the reply that just landed. */ pin: (landed: HTMLElement | null) => void },
) {
  const known = useRef<Set<HTMLElement> | null>(null);
  const was = useRef(new Map<HTMLElement, Seen>());
  const box = useRef<{ rect: DOMRect; at: number; answered: Answered[] } | null>(null);
  const flier = useRef<Flier | null>(null);
  const gliding = useRef(new Set<Animation>());
  /** What's coming in, some of it still waiting to. */
  const coming = useRef(new Set<Animation>());
  /** When what was answered has cleared. */
  const clear = useRef(0);
  const pass = useRef<(play: boolean) => void>(() => {});

  const land = () => {
    const f = flier.current;
    flier.current = null;
    f?.hide.cancel();
    f?.copy.remove();
  };

  const measure = (el: HTMLElement, col: HTMLElement, rows: HTMLElement[]) => {
    const seen = new Map<HTMLElement, Seen>();
    const top = el.scrollTop;
    const view = el.clientHeight;
    // From the end up, as far as a screen above the view.
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const place = placeIn(row, col);
      const y = place.top + col.offsetTop - top;
      if (y > view * 2) continue;
      if (y + place.height < -view) break;
      seen.set(row, { place, kind: kindOf(row), top: y, left: place.left, height: place.height });
    }
    return seen;
  };

  pass.current = (play) => {
    const el = log.current;
    const col = el?.querySelector<HTMLElement>(":scope > .talk-col");
    if (!el || !col) return;
    const rows = rowsOf(col);
    const had = known.current;
    if (!ready || !had) {
      pin(null);
      if (ready) {
        known.current = new Set(rows);
        // Opening: the page is there at once, and what's on it slides in.
        col.animate({ opacity: [0, 1], transform: [reducedMotion() ? "none" : "translateX(6px)", "none"] }, { duration: dur("ui"), easing: ease("snappy") });
      }
      was.current = measure(el, col, rows);
      return;
    }
    const now = new Set(rows);
    const came = rows.filter((r) => !had.has(r)).map((r) => [r, kindOf(r)] as [HTMLElement, TalkKind]);
    const gone = [...had].filter((r) => !now.has(r)).map((r) => [r, kindOf(r)] as [HTMLElement, TalkKind]);
    known.current = now;
    pin(justLanded(rows.map((r) => [r, kindOf(r)] as [HTMLElement, TalkKind]), had));
    const before = was.current;
    const seen = measure(el, col, rows);
    was.current = seen;
    if (!play) return;
    const left = box.current && performance.now() - box.current.at < 1500 ? box.current : null;
    const from = left?.rect ?? null;
    const plan = talkPlan(before, seen, gone, came, el.clientHeight, !!from);
    const still = reducedMotion();
    const main = el.parentElement!;
    // The last read, before anything is written.
    const sent = [...plan.enter].find(([, how]) => how === "send")?.[0];
    const rowAt = sent?.getBoundingClientRect();
    const bubbleAt = sent?.querySelector(".chat-bubble")?.getBoundingClientRect();
    const mainAt = sent ? main.getBoundingClientRect() : null;

    // One sent that didn't go: its words are back in the box, so it just fades from where it got to.
    const f = flier.current;
    if (f && !now.has(f.row) && ![...plan.took.values()].includes(f.row)) {
      flier.current = null;
      plan.leave = plan.leave.filter((row) => row !== f.row);
      const away = f.copy.animate({ opacity: [1, 0] }, { duration: dur("exit"), easing: ease("smooth"), fill: "forwards" });
      const done = () => f.copy.remove();
      away.finished.then(done, done);
    }
    // What was answered clears first; then the rest moves and what's new comes in. Two at once can't be read.
    const answered = plan.leave.some((row) => row.dataset.leave === "answered") || (sent && left?.answered.length);
    const goes = answered ? dur("ui") * 0.6 : plan.leave.some((row) => row.dataset.hop !== undefined) ? dur("exit") : 0;
    // One change can take a few passes: the later ones wait it out too.
    clear.current = Math.max(clear.current, performance.now() + goes);
    const clearing = Math.max(0, clear.current - performance.now());
    // A receipt, or "Put away" under a reply, comes in once the rest has made room for it: later the further that goes.
    const room = still ? 0 : dur("chat") * ([...plan.glide.values()].some(({ y }) => Math.abs(y) > 60) ? 1.1 : 0.5);

    const bring = (el: Element, frames: PropertyIndexedKeyframes, ms: number, delay: number) => {
      const anim = el.animate(frames, { duration: ms, delay, easing: ease("smooth"), fill: "backwards" });
      coming.current.add(anim);
      const done = () => coming.current.delete(anim);
      anim.finished.then(done, done);
    };
    const glide = (row: HTMLElement, x: number, y: number) => {
      const anim = row.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0, 0)" }], { duration: dur("chat"), delay: clearing, easing: ease("smooth"), composite: "add", fill: "backwards" });
      gliding.current.add(anim);
      const done = () => gliding.current.delete(anim);
      anim.finished.then(done, done);
    };
    if (!still)
      for (const [row, { x, y }] of plan.glide) {
        // It would run through what's between: it comes in where it goes, once that has made room.
        if (row.dataset.hop !== undefined && Math.abs(y) > row.offsetHeight * 2) {
          bring(row, { opacity: [0, 1] }, dur("ui"), clearing + room);
          continue;
        }
        glide(row, x, y);
        const f = flier.current;
        if (f && (f.row === row || plan.took.get(row) === f.row)) {
          f.copy.style.top = `${parseFloat(f.copy.style.top) - y}px`;
          glide(f.copy, x, y);
        }
      }
    for (const [row, prev] of plan.took) {
      const f = flier.current;
      if (f?.row === prev) {
        // In the log before it got there: the same flight, for the row it is now.
        const left = Math.max(0, dur("chat") - Number(f.hide.currentTime ?? 0));
        f.hide.cancel();
        f.row = row;
        f.hide = row.animate({ opacity: [0, 0] }, { duration: left });
        f.hide.finished.then(land, () => {});
      } else if (kindOf(row) !== "pet" && kindOf(row) !== "typing") {
        // Taken: it comes up to full strength.
        row.querySelector(".chat-bubble")?.animate({ opacity: [0.72, 1] }, { duration: dur("micro"), easing: ease("smooth") });
      }
    }
    for (const [row, how] of plan.enter) {
      if (how === "send" && from && rowAt && bubbleAt && mainAt && !still) {
        box.current = null;
        land();
        const copy = copyOf(row);
        at(copy, { top: rowAt.top - mainAt.top, left: rowAt.left - mainAt.left, width: rowAt.width, height: rowAt.height });
        main.appendChild(copy);
        // Its words set off from where you typed them.
        copy.animate([{ transform: `translate(${from.left - bubbleAt.left}px, ${from.top - bubbleAt.top}px)` }, { transform: "none" }], { duration: dur("chat"), easing: ease("smooth") });
        const hide = row.animate({ opacity: [0, 0] }, { duration: dur("chat") });
        flier.current = { row, copy, hide };
        hide.finished.then(land, () => {});
        continue;
      }
      // The face was beside the dots already.
      const over = plan.took.get(row);
      const parts = over ? ([...row.children].filter((c) => !c.classList.contains("chat-say-pet")) as HTMLElement[]) : [row];
      // One that glides in has its way there: a rise would take its place.
      const rise = still || (!over && plan.glide.has(row)) ? "none" : how === "land" ? "translateY(8px)" : "translateY(4px)";
      for (const part of parts) bring(part, rise === "none" ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [rise, "none"] }, dur(how === "land" ? "chat" : "ui"), clearing + (row.matches("[data-hop], .chat-back") ? room : 0));
    }
    // Answered on a reply: your picks stay a beat, then give way to the answer.
    if (left?.answered.length && sent) {
      for (const { needs, copy, place } of left.answered) {
        if (!needs.isConnected) continue;
        at(copy, { ...place, top: place.top + el.scrollTop - col.offsetTop });
        col.appendChild(copy);
        fold(copy, still);
        // And what's under it in the reply, which has moved up into its room.
        for (let part: Element | null = needs; part; part = part.nextElementSibling) bring(part, { opacity: [0, 1] }, dur("ui"), clearing);
      }
      left.answered = [];
    }
    const leaving = [...plan.leave, ...[...plan.took.values()].filter((r) => kindOf(r) === "typing")];
    for (const row of leaving) {
      const p = before.get(row);
      if (!p) continue;
      const copy = copyOf(row);
      // Where it was on screen, which the talk may have scrolled past since.
      at(copy, { ...p.place, top: p.top + el.scrollTop - col.offsetTop });
      col.appendChild(copy);
      if (row.dataset.leave === "answered") {
        fold(copy, still);
        continue;
      }
      const anim = copy.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: still ? "none" : "scale(0.98)" }], { duration: dur("exit"), easing: ease("smooth"), fill: "forwards" });
      const done = () => copy.remove();
      anim.finished.then(done, done);
    }
  };

  useLayoutEffect(() => pass.current(true), [ready, ...version]);
  useEffect(() => {
    const el = log.current;
    const col = el?.querySelector(":scope > .talk-col");
    if (!el || !col) return;
    // A fold opening, a picture coming in: the places are new, and nothing plays.
    const grown = new ResizeObserver(() => pass.current(false));
    grown.observe(col);
    let last = el.scrollTop;
    const scrolled = () => {
      const by = el.scrollTop - last;
      last = el.scrollTop;
      for (const s of was.current.values()) s.top = s.place.top + (col as HTMLElement).offsetTop - last;
      if (by && flier.current && !gliding.current.size) land();
    };
    // Your hand on it stops what's moving.
    const stop = () => {
      if (gliding.current.size) {
        for (const a of [...gliding.current, ...coming.current]) a.cancel();
        gliding.current.clear();
        coming.current.clear();
        // And what was on its way out: the rest is in its place already.
        for (const ghost of col.querySelectorAll("[data-ghost]")) ghost.remove();
        clear.current = 0;
      }
      land();
    };
    el.addEventListener("scroll", scrolled, { passive: true });
    el.addEventListener("wheel", stop, { passive: true });
    return () => {
      grown.disconnect();
      el.removeEventListener("scroll", scrolled);
      el.removeEventListener("wheel", stop);
      land();
    };
  }, [log]);

  return {
    /** Your words are leaving `el`, the box they were typed in. */
    sendFrom: (from: Element | null) => {
      const el = log.current;
      const col = el?.querySelector<HTMLElement>(":scope > .talk-col");
      const answered = [...was.current.keys()].flatMap((row): Answered[] => {
        const needs = row.isConnected && row.querySelector<HTMLElement>(".rd-needs:has(.rd-pick.is-on:not(.is-sent))");
        if (!needs || !col) return [];
        const place = placeIn(needs, col);
        return [{ needs, copy: copyOf(needs), place: { ...place, top: place.top + col.offsetTop - el!.scrollTop } }];
      });
      box.current = from ? { rect: from.getBoundingClientRect(), at: performance.now(), answered } : null;
    },
    /** After the view changed size: follow the end, gliding there. */
    settle: () => pass.current(true),
  };
}
