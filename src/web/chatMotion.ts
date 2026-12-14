// The phone's chat moving like Duet (S110). The Read view draws the chat;
// this watches it from outside, as heldReply.ts does, and moves it:
// - the glide: when rows come, go or change size, the rows that moved
//   slide from where they stood to their new place on the spring;
// - your message leaves the reply box as a shape the box's width and
//   shrinks into its bubble, while the last Seen fades out where it was;
// - Seen shows SEEN_DELAY_MS after the send, the chat gliding again for it;
// - the pill builds: its dot, then each word, its width springing to fit;
// - a "• • •" bubble waits where the reply will go, and the reply grows
//   out of it, its text revealed left to right.
// Only transform, opacity and clip-path move, plus the pill's width. A
// touch or a wheel on the chat ends a glide. chatMotionPlan.ts decides each
// move, and under Reduce motion decides none.
import { useEffect } from "react";
import { springCss } from "../nebula/motion";
import { glideOffsets, landPlan, morphPlan, pillBuild, seenWait, settleMs, type Box } from "./chatMotionPlan";
import "./motion.css";
import { reducedMotion } from "../nebula/reducedMotion";

const COL = ".app.is-phone .reader.is-bubbles .rd-scroll > .rd-col";
/** A send this long before your bubble shows still morphs into it. */
const SEND_WINDOW_MS = 1500;
/** The pill's words with nothing under way yet: no waiting bubble then.
 *  arrival.ts's words for those phases, and the Read view's word before
 *  it knows the phase. */
const NOT_WORKING = new Set(["Sending", "Getting ready", "Working"]);

const EASE = typeof CSS !== "undefined" && CSS.supports("transition-timing-function", "linear(0, 1)") ? springCss() : "cubic-bezier(0.2, 0.8, 0.2, 1)";
const SETTLE = settleMs();

/** The last send from the reply box: where its text box stood. */
let lastSend: { box: Box; pad: { left: number; top: number }; at: number; used: boolean } | null = null;

const reduced = reducedMotion;
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};
const pads = (el: Element) => {
  const cs = getComputedStyle(el);
  return { left: parseFloat(cs.paddingLeft) || 0, top: parseFloat(cs.paddingTop) || 0 };
};

export function useChatMotion(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const stopSends = watchSends();
    let chat: { col: HTMLElement; stop: () => void } | null = null;
    // The chat comes and goes with the thread (and Chat bubbles); look for it.
    const look = () => {
      const col = document.querySelector<HTMLElement>(COL);
      if (col === (chat?.col ?? null)) return;
      chat?.stop();
      chat = col ? { col, stop: moveChat(col) } : null;
    };
    look();
    const timer = window.setInterval(look, 400);
    return () => {
      window.clearInterval(timer);
      chat?.stop();
      stopSends();
    };
  }, [on]);
}

/** Where the reply box's text stood when you sent it: Enter in it, or Send. */
function watchSends(): () => void {
  const take = (box: HTMLTextAreaElement) => {
    if (!box.value.trim()) return;
    lastSend = { box: boxOf(box), pad: pads(box), at: performance.now(), used: false };
  };
  const key = (e: KeyboardEvent) => {
    const t = e.target;
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && t instanceof HTMLTextAreaElement && t.closest(".rd-compose")) take(t);
  };
  const click = (e: MouseEvent) => {
    const send = (e.target as Element | null)?.closest?.(".rd-compose > .btn-primary");
    const box = send?.parentElement?.querySelector("textarea");
    if (box) take(box);
  };
  document.addEventListener("keydown", key, true);
  document.addEventListener("click", click, true);
  return () => {
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("click", click, true);
  };
}

/** Moves one chat column until stopped. */
function moveChat(col: HTMLElement): () => void {
  const scroller = col.parentElement as HTMLElement;
  const reader = col.closest<HTMLElement>(".reader")!;
  // As the chat stood when it last settled: each row's top in the column,
  // the column's top in the view, whether it was at the bottom, and the
  // waiting bubble and Seens on screen.
  let tops = new Map<Element, number>();
  let colTop = 0;
  let pinned = true;
  let dotsBox: Box | null = null;
  let seens = new Map<Element, Box>();
  const glides = new Map<Element, Animation>();
  const pillWidth = new WeakMap<Element, number>();
  const timers = new Set<number>();
  // A morph under way: what it hides until the shape lands.
  let morphing: { holds: Animation[] } | null = null;
  let busy = false;

  const viewTop = () => scroller.getBoundingClientRect().top;
  const measure = () => {
    const top = viewTop();
    colTop = col.getBoundingClientRect().top - top;
    pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    const dots = col.querySelector(":scope > .rd-pill-row > .phone-dots > .phone-dots-bubble");
    dotsBox = dots ? boxOf(dots) : null;
    seens = new Map([...col.querySelectorAll(":scope > .rd-seen")].map((s) => [s, boxOf(s)]));
  };
  const settle = () => {
    tops = new Map();
    for (const row of col.children) if ((row as HTMLElement).offsetParent) tops.set(row, (row as HTMLElement).offsetTop - col.offsetTop);
    measure();
  };

  /** How far a row is still off its place, part way through a glide. */
  const drift = (el: Element) => {
    if (!glides.has(el)) return 0;
    const m = getComputedStyle(el).transform;
    return m && m !== "none" ? new DOMMatrixReadOnly(m).m42 : 0;
  };
  const glide = (el: Element, dy: number) => {
    glides.get(el)?.cancel();
    const a = el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: SETTLE, easing: EASE });
    glides.set(el, a);
    a.onfinish = () => glides.get(el) === a && glides.delete(el);
  };
  const endGlides = () => {
    for (const a of glides.values()) a.finish();
    glides.clear();
  };

  /** Over the chat, for the shapes that move between places. */
  const layer = () => {
    let l = reader.querySelector<HTMLElement>(":scope > .phone-motion-layer");
    if (!l) {
      l = document.createElement("div");
      l.className = "phone-motion-layer";
      l.setAttribute("aria-hidden", "true");
      reader.append(l);
    }
    return l;
  };
  const place = (el: HTMLElement, b: Box, origin: DOMRect) =>
    Object.assign(el.style, { left: `${b.left - origin.left}px`, top: `${b.top - origin.top}px`, width: `${b.width}px`, height: `${b.height}px` });
  const tidy = () => {
    const l = reader.querySelector(":scope > .phone-motion-layer");
    if (l && !l.childElementCount) l.remove();
  };

  /** A Seen that went fades out where it stood. */
  const fadeOut = (b: Box, from: Element) => {
    const l = layer();
    const ghost = from.cloneNode(true) as HTMLElement;
    place(ghost, b, l.getBoundingClientRect());
    l.append(ghost);
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-out", fill: "forwards" }).onfinish = () => {
      ghost.remove();
      tidy();
    };
  };

  /** Your message leaving the reply box for its bubble. */
  const morph = (bubble: HTMLElement, red: boolean) => {
    const send = lastSend;
    if (!send || send.used || performance.now() - send.at > SEND_WINDOW_MS) return;
    send.used = true;
    const b = boxOf(bubble);
    const plan = morphPlan(send.box, b, { box: send.pad, bubble: pads(bubble) }, red);
    if (!plan) return;
    const l = layer();
    const origin = l.getBoundingClientRect();
    const shape = document.createElement("div");
    shape.className = "phone-morph-shape";
    place(shape, plan.frame, origin);
    shape.style.background = getComputedStyle(bubble).backgroundColor;
    const text = bubble.cloneNode(true) as HTMLElement;
    text.removeAttribute("data-n");
    place(text, b, origin);
    l.append(shape, text);
    const hold = bubble.animate([{ opacity: 0 }, { opacity: 0 }], { duration: plan.duration, fill: "forwards" });
    morphing = { holds: [hold] };
    shape.animate([{ clipPath: plan.clip.from }, { clipPath: plan.clip.to }], { duration: plan.duration, easing: EASE, fill: "forwards" });
    const move = text.animate([{ transform: `translate(${plan.text.x}px, ${plan.text.y}px)` }, { transform: "none" }], {
      duration: plan.duration,
      easing: EASE,
    });
    move.onfinish = move.oncancel = () => {
      for (const h of morphing?.holds ?? []) h.cancel();
      morphing = null;
      shape.remove();
      text.remove();
      tidy();
    };
  };

  /** The reply growing out of the waiting bubble, then its text swept in. */
  const land = (reply: HTMLElement, from: Box | null, red: boolean) => {
    const plan = landPlan(from, boxOf(reply), red);
    if (!plan) return;
    // Its own rise and fade (arrival.css) would be a second block popping in.
    reply.setAttribute("data-landed", "");
    reply.animate(plan.frames, { duration: plan.duration, easing: "linear" });
    for (const part of reply.children) {
      if (part.matches(".rd-tools")) continue;
      part.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }], { duration: plan.sweep, easing: "ease-out", fill: "backwards" });
    }
  };

  /** Seen that came sooner than SEEN_DELAY_MS after the send waits out the rest. */
  const holdSeen = (seen: HTMLElement, red: boolean) => {
    const wait = seenWait(lastSend?.at ?? null, performance.now(), red);
    if (!wait) return;
    seen.style.display = "none";
    const t = window.setTimeout(() => {
      timers.delete(t);
      seen.style.display = "";
      handle([]);
    }, wait);
    timers.add(t);
  };

  /** The "• • •" bubble, above the pill while the agent works. */
  const syncDots = (landing: boolean) => {
    const row = col.querySelector<HTMLElement>(":scope > .rd-pill-row");
    const word = row?.querySelector(".rd-pill-word:not(.is-out)")?.textContent?.trim() ?? "";
    const leaving = !!row?.classList.contains("is-out");
    const dots = row?.querySelector(":scope > .phone-dots");
    // The turn ending a moment before its reply shows: the bubble stays,
    // fading with the pill, for the reply to grow out of.
    if (leaving && !landing) return;
    const want = !!row && !leaving && !landing && !NOT_WORKING.has(word);
    if (want && !dots) {
      const wrap = document.createElement("div");
      wrap.className = "phone-dots";
      wrap.setAttribute("aria-hidden", "true");
      const bubble = document.createElement("span");
      bubble.className = "phone-dots-bubble";
      bubble.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
      wrap.append(bubble);
      row!.prepend(wrap);
    } else if (!want && dots) dots.remove();
  };

  /** The pill's word, built one word at a time with its width springing. */
  const buildPill = (red: boolean) => {
    for (const word of col.querySelectorAll<HTMLElement>(".rd-pill-word:not(.is-out):not([data-built])")) {
      word.setAttribute("data-built", "");
      const box = word.parentElement as HTMLElement;
      const was = pillWidth.get(box) ?? null;
      const final = parseFloat(box.style.width) || word.offsetWidth;
      pillWidth.set(box, final);
      if (red) continue;
      // React set this span's text and won't touch it again: a new word is a new span.
      const spans: HTMLElement[] = [];
      const parts = (word.textContent ?? "").split(/(\s+)/).filter(Boolean);
      word.textContent = "";
      for (const p of parts) {
        if (/^\s+$/.test(p)) word.append(p);
        else {
          const s = document.createElement("span");
          s.textContent = p;
          spans.push(s);
          word.append(s);
        }
      }
      const left = word.getBoundingClientRect().left;
      const ends = spans.map((s, i) => (i === spans.length - 1 ? final : Math.min(final, s.getBoundingClientRect().right - left)));
      const plan = pillBuild(ends, was, red);
      if (!plan) continue;
      word.classList.add("is-built");
      spans.forEach((s, i) => s.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay: plan.delays[i], easing: "ease-out", fill: "backwards" }));
      box.animate(
        plan.width.frames.map((f) => ({ offset: f.offset, width: `${f.value}px` })),
        { duration: plan.width.duration, easing: "linear" },
      );
    }
  };

  function handle(records: MutationRecord[]) {
    if (busy) return;
    busy = true;
    try {
      const red = reduced();
      const added: HTMLElement[] = [];
      const removed: Element[] = [];
      for (const r of records) {
        if (r.target !== col) continue;
        for (const n of r.addedNodes) if (n instanceof HTMLElement && n.parentElement === col) added.push(n);
        for (const n of r.removedNodes) if (n instanceof Element && !n.isConnected) removed.push(n);
      }
      // What this file changes in the chat's layout comes first, so the glide covers it.
      for (const el of added) if (el.matches(".rd-seen")) holdSeen(el, red);
      const reply = added.find((el) => el.matches(".rd-reply.is-new"));
      const waited = dotsBox;
      syncDots(!!reply);
      buildPill(red);
      // Sending… handed over to the log's copy of your message: one bubble.
      const outbox = removed.find((el) => el.matches(".rd-you.is-sending"));
      const mine = added.find((el) => el.matches(".rd-you:not(.is-sending, .is-queued)"));
      if (outbox && mine && tops.has(outbox)) {
        tops.set(mine, tops.get(outbox)!);
        if (morphing) morphing.holds.push(mine.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 400, fill: "forwards" }));
      }
      for (const el of removed) {
        const b = seens.get(el);
        if (b && !red) fadeOut(b, el);
      }

      const rows = [...col.children] as HTMLElement[];
      const known = rows.filter((r) => tops.has(r));
      // A different thread, or the first look: nothing to glide from.
      if (known.length * 2 >= rows.length && tops.size) {
        // At the bottom, the chat goes straight to the new bottom and the
        // rows glide there instead of the view scrolling.
        if (pinned) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
        const top = viewTop();
        const nowTop = col.getBoundingClientRect().top - top;
        const moves = known.map((el) => ({
          before: tops.get(el)! + colTop + drift(el),
          after: el.offsetTop - col.offsetTop + nowTop,
          height: el.offsetHeight,
        }));
        const offsets = glideOffsets(moves, scroller.clientHeight, red);
        offsets.forEach((dy, i) => {
          if (dy !== null) glide(known[i], dy);
          else if (red) glides.get(known[i])?.finish();
        });
        // A new row at the foot rides in with the row before it, rather
        // than standing in its place while that row slides over it. One
        // between rows that glide waits for them, then fades in.
        let ride: number | null = null;
        const lastKnown = rows.lastIndexOf(known[known.length - 1]);
        rows.forEach((row, at) => {
          const i = known.indexOf(row);
          if (i >= 0) ride = offsets[i];
          else if (ride === null || row === reply || row.matches(".rd-you")) return;
          else if (at > lastKnown) glide(row, ride);
          else row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: SETTLE / 2, easing: "ease-out", fill: "backwards" });
        });
        for (const el of added) if (el.matches(".rd-you")) morph(el, red);
        if (reply) land(reply, waited, red);
      }
      settle();
    } finally {
      mo.takeRecords();
      busy = false;
    }
  }

  const mo = new MutationObserver(handle);
  mo.observe(col, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "open"] });
  const ro = new ResizeObserver(() => handle([]));
  ro.observe(col);
  const onScroll = () => measure();
  scroller.addEventListener("scroll", onScroll, { passive: true });
  scroller.addEventListener("touchstart", endGlides, { passive: true });
  scroller.addEventListener("wheel", endGlides, { passive: true });
  settle();
  return () => {
    mo.disconnect();
    ro.disconnect();
    scroller.removeEventListener("scroll", onScroll);
    scroller.removeEventListener("touchstart", endGlides);
    scroller.removeEventListener("wheel", endGlides);
    for (const t of timers) window.clearTimeout(t);
    endGlides();
    reader.querySelector(":scope > .phone-motion-layer")?.remove();
  };
}
