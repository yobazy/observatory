import { treeName } from "../nebula/copies";
import { useAnswers } from "./useAnswers";
import { claimSend, releaseSend } from "../nebula/sendClaims";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flash, setState, useAppState } from "../nebula/store";
import { clearNotice } from "../nebula/notices";
import { leadStanding } from "../nebula/leadCardSend";
import { isAway, onWanted, outOf, sendCard, takeWanted, useNotArrived, useOuts } from "../nebula/answerSend";
import { bringBack, offWords, putOff as putOffTo, useLater, useWaitingNow } from "../nebula/laterStore";
import { PanelGlyph } from "./SidebarParts";
import { showList, useListAway } from "./useListHidden";
import { onCard } from "../nebula/litThread";
import { onLeadCard } from "../nebula/leadWaiting";
import { carriedAnswer } from "../nebula/carriedAsks";
import { askingNow, recheck, useWaiting, type Waiting } from "../nebula/decisions";
import { suggested, type Card } from "../nebula/replycard";
import { useOverlayKeys } from "./Overlay";
import { InboxItem, PromptItem } from "./InboxItem";
import { NO_ANSWER, draftStale, firstQuestion, keepWritten, outgoing, recommendedFor, staleIn, standing, unanswered, withPicks, type Answer } from "../nebula/inboxAnswers";
import { ForkGlyph, InboxDone, InboxKeys } from "./InboxKeys";
import { Pending, useLoadPhase } from "./Loaded";
import { withPreselect } from "../nebula/confirmPick";
import { OpenCard, stepIn, strayKey, waitingLine, withHeld } from "../nebula/decisionStep";
import { modalOpen } from "../nebula/reducedMotion";
import type { KeyHandler, Keys } from "./InboxHead";
import { useResolved } from "../nebula/resolvedStore";
import { CloseOnEsc, InboxStrip } from "./InboxStrip";
import { InboxRail, keyOf, projectLine } from "./InboxRail";
import "./decisionsPage.css";
import { BEHIND, Behind, Trail } from "./DecisionDeck";
import { runOf } from "../nebula/decisionRun";
import { underWay } from "../nebula/answerOut";
import { RollingNumber } from "./RollingNumber";
import { Moving } from "./InboxMoving";
import { editable, typingIn, useTyping } from "./useTyping";
import { SendAllDialog } from "./SendAllDialog";
import { saidLines, takeBack } from "../nebula/bulkAnswers";
export { ForkGlyph } from "./InboxKeys";

/** The open card, kept too: coming back is to the card you left. */
const opened = new OpenCard();
/** A thread's newer reply goes on in the same box. Not its terminal's next
 *  question: words typed for one could answer the other. */
const sameBox = (a: Waiting, b: Waiting) => a.agent.id === b.agent.id && !a.prompt && !b.prompt;

/** Decisions (⌥⌘J): every thread whose latest reply asks you to decide
 *  something, to answer one after another without opening each. One question
 *  has the page; how many are left is a slim strip in its band, and the whole
 *  list opens from there. What you pick on a card stays while you move
 *  between them, so several can be answered and sent together. */
export function InboxView() {
  const state = useAppState();
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const found = useWaiting();
  const load = useLoadPhase(found === null);
  // How long each has waited, kept current while the list is open, and
  // each card checked against its thread's latest reply.
  const [, tick] = useState(0);
  useEffect(() => {
    recheck();
    const t = window.setInterval(() => {
      tick((n) => n + 1);
      recheck();
    }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  // Answered here: gone from the list while its answer is on its way, and
  // back if that doesn't arrive (answerSend.ts). `sent`: let go of without an
  // answer. A card on its way out keeps its place until its animation ends.
  const outs = useOuts();
  const later = useLater();
  const resolved = useResolved();
  // A prompt's is counted as its card goes, not while that's still up.
  const stillUp = (id: string, at: number) => (found ?? []).some((w) => w.prompt && w.agent.id === id && at > w.agent.status_changed_at);
  const run = runOf(resolved, Date.now()).filter((r) => !stillUp(r.id, r.at));
  const going = Object.values(outs).filter((h) => !h.stays && (underWay(h.phase) || h.phase === "queued")).map((h) => h.agent);
  const listAway = useListAway();
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<{ w: Waiting; at: number; out?: true }[]>([]);
  const gone = (w: Waiting) => sent.has(keyOf(w)) || isAway(w.agent.id, keyOf(w)) || leaving.some((l) => keyOf(l.w) === keyOf(w));
  const shown = (found ?? []).filter((w) => !gone(w));
  // The reply card you're typing in stays when its thread moves on without
  // you, marked, until you move on too. A terminal's goes, box and all.
  const was = useRef<{ card: Waiting; at: number } | null>(null);
  const isHeld = useRef(false);
  // One whose answer found its thread gone on: it stays the same way.
  const hold = useRef<string | null>(null);
  const heldIn = was.current && !was.current.card.prompt && !gone(was.current.card) && (isHeld.current || hold.current === keyOf(was.current.card) || typingIn() === keyOf(was.current.card)) ? was.current : null;
  const kept = withHeld(shown, found && heldIn, keyOf, sameBox);
  isHeld.current = kept.held;
  const heldKey = kept.held && heldIn ? keyOf(heldIn.card) : null;
  const all = kept.list;
  for (const l of [...leaving].sort((a, b) => a.at - b.at)) all.splice(Math.min(l.at, all.length), 0, l.w);
  const [, bump] = useState(0);
  const isOff = (w: Waiting) => later.until(keyOf(w)) !== null;
  // One whose time has come is back at the top.
  const here = all.filter((w) => !isOff(w));
  // So is one whose answer didn't arrive.
  const first = (w: Waiting) => later.back(keyOf(w)) || outOf(w.agent.id)?.key === keyOf(w);
  const list = [...here.filter(first), ...here.filter((w) => !first(w))];
  const putOff = all.filter(isOff);
  // Each thread's picks and typing, so moving away keeps them. Kept by
  // thread rather than by card: a newer reply landing under your picks
  // shows them as changed instead of dropping them unseen.
  const [answers, setAnswers] = useAnswers();
  const answerOf = (w: Waiting) => onLeadCard(w, answers[w.agent.id] ?? NO_ANSWER);
  const setAnswer = (k: string, f: (a: Answer) => Answer) => setAnswers((s) => ({ ...s, [k]: f(s[k] ?? NO_ANSWER) }));
  const forget = (w: Waiting) => setAnswers(({ [w.agent.id]: _, ...rest }) => rest);
  // The card keys go to: the one on screen, till it leaves or you move on.
  useState(() => opened.back());
  // One put off comes up only when you go to it: with nothing else left, you're done.
  const [atLater, setAtLater] = useState<string | null>(null);
  const goTo = (k: string, waitFrom?: number) => {
    if (k === focus) return;
    setAtLater(putOff.some((w) => keyOf(w) === k) ? k : null);
    isHeld.current = false;
    hold.current = null;
    opened.goTo(k, waitFrom);
    bump((n) => n + 1);
  };
  // Later cards come last, and can have the keys too.
  const live = [...list, ...putOff].filter((w) => !leaving.some((l) => keyOf(l.w) === keyOf(w)));
  // Where it stands in the list's order, for "3 of 9 ‹ ›" and j/k.
  const openNow = live.filter((w) => !isOff(w)).length;
  const finished = found !== null && !openNow && !(atLater && live.some((w) => keyOf(w) === atLater));
  const step = found === null || finished ? stepIn([], null, 0) : opened.in(live.map(keyOf), Date.now(), openNow);
  const focus = step.key;
  // The Inbox beside it lights that thread's row.
  const lit = live.find((w) => keyOf(w) === focus)?.agent.id ?? null;
  useEffect(() => onCard(lit), [lit]);
  useEffect(() => () => onCard(null), []);
  const behind = live.filter((w, i) => i > step.at && !isOff(w)).slice(0, BEHIND).map((w) => ({ key: keyOf(w), agent: w.agent.id, name: w.agent.name }));
  const missing = useNotArrived(focus);
  // Which way the next one comes in: from the right as you go on, or answer.
  const last = useRef<{ key: string | null; at: number; way: "" | "fwd" | "back" | "after" }>({ key: null, at: 0, way: "" });
  if (focus !== last.current.key) last.current = { key: focus, at: step.at, way: last.current.key === null ? last.current.way : step.at < last.current.at && step.at >= 0 ? "back" : leaving.length ? "after" : "fwd" };
  const openAt = all.findIndex((w) => keyOf(w) === focus);
  was.current = openAt >= 0 ? { card: all[openAt], at: openAt } : null;
  const typing = useTyping();
  const handler = useRef<KeyHandler | null>(null);
  // The focused card sets it again as it renders below.
  handler.current = null;
  const rail = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const laterButton = useRef<HTMLButtonElement>(null);
  const noButton = useRef<HTMLButtonElement>(null);
  const moveTo = (k: string, waitFrom?: number) => {
    goTo(k, waitFrom);
    requestAnimationFrame(() => rail.current?.querySelector(`[data-key="${CSS.escape(k)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  // Back where you left off, its row in sight.
  useEffect(() => {
    if (load.phase === "content") rail.current?.querySelector(".inbox-row.is-on")?.scrollIntoView({ block: "nearest" });
  }, [load.phase]);
  // Asked for from elsewhere: "Show", on an answer that didn't arrive or a card that's back.
  const wanted = useRef<string | null>(null);
  useEffect(() => onWanted(() => bump((n) => n + 1)), []);
  useEffect(() => {
    wanted.current = takeWanted() ?? wanted.current;
    const w = wanted.current && live.find((x) => x.agent.id === wanted.current);
    if (!w) return;
    wanted.current = null;
    moveTo(keyOf(w));
  });
  // A new card starts at its top.
  useLayoutEffect(() => {
    pane.current?.scrollTo({ top: 0 });
  }, [focus]);
  // Cards whose answer is on its way, so neither Send nor Send all sends it
  // again while the first is still out.
  const inFlight = useRef(new Set<string>());
  const claim = (k: string) => {
    const agent = k.slice(0, k.lastIndexOf(":"));
    if (inFlight.current.has(k) || !claimSend(agent)) return false;
    inFlight.current.add(k);
    return true;
  };
  const release = (k: string) => inFlight.current.delete(k) && releaseSend(k.slice(0, k.lastIndexOf(":")));
  // Claimed and checked: on its way, and the claim goes with it.
  const deliver = (w: Waiting, a: Answer, text: string, late?: string) => {
    inFlight.current.delete(keyOf(w));
    bringBack(keyOf(w));
    return sendCard(w, a, text, late);
  };
  // Cards with an answer ready to go, for sending together. Not the ones put
  // off with Later: that's what Later is for.
  const started = list.flatMap((w) => {
    if (keyOf(w) === heldKey || leaving.some((l) => keyOf(l.w) === keyOf(w)) || inFlight.current.has(keyOf(w))) return [];
    // Not one with a pick made, or words written, for a version of its card that's gone.
    if (w.prompt || staleIn(w.card, w.n, answerOf(w)).length || draftStale(w.card, w.n, answerOf(w)) || !outgoing(w.earlier, answerOf(w))) return [];
    // As its card shows it, what's picked for you too.
    // Each of those is for the version of its question that's up now.
    const picks = withPreselect(answerOf(w).picks, w.card ? suggested(w.card) : {}, state.prefs.preselectRecommended === true);
    const filled = Object.fromEntries(Object.entries(picks).filter(([n]) => !(n in answerOf(w).picks)));
    const a = carriedAnswer(w.card, w.n, w.earlier, w.card ? { ...withPicks(answerOf(w), w.card, w.n, filled), picks } : answerOf(w));
    return [{ w, a, text: outgoing(w.earlier, a), left: unanswered(w.card, w.earlier, a, !w.lead).length > 0, lines: saidLines(w.card, w.earlier, a, !w.lead) }];
  });
  // Nor one with a decision still unanswered: that goes only from its card.
  const ready = started.filter((r) => !r.left);
  const oldWords = list.filter((w) => !w.prompt && draftStale(w.card, w.n, answerOf(w)));
  // The ones whose reply recommends something you haven't started on.
  const recommendable = list.filter(
    (w) => !w.prompt && w.card && keyOf(w) !== heldKey && !leaving.some((l) => keyOf(l.w) === keyOf(w)) && Object.keys(recommendedFor(w.card, answerOf(w))).length,
  );
  const pickedNote = useRef<string | null>(null);
  const pickRecommended = () => {
    const made: Record<string, Answer> = {};
    for (const w of recommendable) made[w.agent.id] = withPicks(answerOf(w), w.card!, w.n, recommendedFor(w.card!, answerOf(w)));
    const before = answers;
    setAnswers((s) => ({ ...s, ...made }));
    pickedNote.current = recommendable.length === 1 ? "Picked what 1 thread recommends" : `Picked what ${recommendable.length} threads recommend`;
    flash(pickedNote.current, 8000, {
      label: "Undo",
      run: () => setAnswers((s) => takeBack(s, made, before)),
    });
  };
  // The list opens over the page from its count (InboxStrip.tsx).
  const [listOpen, setListOpen] = useState(false);
  const [sendingAll, setSendingAll] = useState(false);
  // An answer goes only to the version of each decision you picked on: the
  // thread is read again just before, since a reply can land (or be
  // replaced) without the list hearing of it yet.
  const changedSince = async (w: Waiting, a: Answer) => (w.lead ? leadStanding(w, a) : standing(w.card, w.n, a, await askingNow(w.agent)));
  // Held back: the picks it changed under go, and the card shows what's
  // there now, marked, for picking again.
  const heldBack = (w: Waiting, stale: number[]) => {
    setAnswer(w.agent.id, (a) => keepWritten(onLeadCard(w, a), stale));
    recheck([w.agent.id]);
  };
  // Its thread went on first: the open card stays, marked, with what you picked.
  const movedOn = (w: Waiting) => {
    if (keyOf(w) === focus) hold.current = keyOf(w);
    recheck([w.agent.id]);
  };
  // Send all lists what's about to go first, but for the one card on screen.
  // By card, with the words listed: only those go.
  const [listed, setListed] = useState<typeof ready | null>(null);
  const still = (r: (typeof ready)[number]) => ready.some((x) => keyOf(x.w) === keyOf(r.w) && x.text === r.text && JSON.stringify(x.lines) === JSON.stringify(r.lines));
  const askSendAll = () => {
    if (sendingAll || listed) return;
    if (ready.length > 1 || (ready.length === 1 && keyOf(ready[0].w) !== focus)) setListed(ready);
    else void sendAll(ready);
  };
  const sendAll = async (those: typeof ready) => {
    if (sendingAll) return;
    const go = those.filter(({ w }) => claim(keyOf(w)));
    if (!go.length) {
      // They're on their way already.
      if (those.length) return;
      if (started.length) flash(started.length === 1 ? `${started[0].w.agent.name} still has a decision unanswered` : `${started.length} cards still have a decision unanswered`);
      else if (oldWords.length) flash(`What you wrote for ${oldWords[0].agent.name} was for an earlier question. Send it from its card.`, 6000);
      return;
    }
    // Its Undo is done with, and would keep what was sent from showing.
    if (state.noticeAction && state.notice === pickedNote.current) clearNotice();
    setSendingAll(true);
    const got = await Promise.all(
      go.map(({ w, a, text }) =>
        changedSince(w, a)
          .then((stale) => {
            if (stale === "moved") {
              movedOn(w);
              return "moved" as const;
            }
            if (stale === "words" || stale.length) {
              heldBack(w, stale === "words" ? [] : stale);
              return "held" as const;
            }
            const got = deliver(w, a, text);
            return got.then((h) => (h.phase === "failed" || h.phase === "unknown" ? null : h.phase === "queued" ? "queued" : keyOf(w)));
          })
          .finally(() => release(keyOf(w))),
      ),
    );
    setSendingAll(false);
    const ok = got.filter((k): k is string => !!k && k !== "held" && k !== "moved");
    const held = got.filter((k) => k === "held").length;
    const moved = got.filter((k) => k === "moved").length;
    const failed = go.length - ok.length - held - moved;
    const left = `${failed === 1 ? "its answer is" : "their answers are"} still here`;
    const changed = held ? `. ${held === 1 ? "1 card" : `${held} cards`} changed before ${held === 1 ? "its answer" : "their answers"} went: look again there` : "";
    const kept = those.length - go.length;
    const waits = kept ? `. ${kept === 1 ? "1 waits" : `${kept} wait`} on an answer already on its way` : "";
    const went = moved ? `. ${moved === 1 ? "1 thread" : `${moved} threads`} had moved on, so ${moved === 1 ? "its answer" : "their answers"} didn't go` : "";
    flash(
      !ok.length && !held && !moved && failed
        ? `${failed === 1 ? "The answer didn't arrive" : `None of the ${failed} answers arrived`}; ${left}${waits}`
        : `${ok.length ? `Sent ${ok.length === 1 ? "1 answer" : `${ok.length} answers`}` : "Nothing sent"}${changed}${went}${waits}${failed ? `. ${failed} didn't arrive; ${left}` : ""}`,
      failed || held || moved || kept ? 6000 : undefined,
    );
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editable(e.target)) {
        // Back from the reply box to the list; Esc again closes it.
        if (e.key === "Escape") e.target.blur();
        return;
      }
      // Nor for the card, with a row or button of the list beside it focused.
      if (e.target instanceof Element && e.target.closest(".column-sidebar")) return;
      if (e.ctrlKey || e.altKey || (e.metaKey && e.key !== "Enter") || e.isComposing) return;
      // A dialog over the page has the keys.
      if (e.key === "Escape" || e.key === "Tab" || modalOpen()) return;
      // Still typing, into a box that has just gone: not a key for the card.
      if (typing.takes()) return e.preventDefault();
      // A focused control takes Enter and Space itself, but an option you
      // just clicked keeps focus, and Enter there means send.
      const control = e.target instanceof Element ? e.target.closest("button, a, summary, [role=button]") : null;
      if (control && (e.key === " " || (e.key === "Enter" && !control.matches(".rd-opt, .rd-pick")))) return;
      if (e.key === "j" || e.key === "ArrowDown" || e.key === "k" || e.key === "ArrowUp") {
        const to = e.key === "j" || e.key === "ArrowDown" ? step.next : step.prev;
        if (to) moveTo(to);
      } else if (e.key === "Enter" && e.shiftKey) {
        askSendAll();
      } else if (e.key === "R" && e.shiftKey) {
        if (recommendable.length) pickRecommended();
      } else if (e.repeat || (/^([1-9a-z]|Enter)$/i.test(e.key) && opened.takes())) {
        // Held down, or the card has only just come up: meant for the one before.
      } else if (!handler.current?.(e)) return void (strayKey(e.key) && typing.stray());
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const keysFor = (w: Waiting): Keys => ({
    focused: keyOf(w) === focus,
    held: keyOf(w) === heldKey,
    handler,
    later: later.until(keyOf(w)),
    back: later.back(keyOf(w)),
    laterButton: keyOf(w) === focus ? laterButton : noButton,
    onLater: (until) => {
      if (!until) return bringBack(keyOf(w));
      putOffTo(keyOf(w), until, w.agent.name);
      isHeld.current = false;
      hold.current = null;
      // On to the card that takes its place, not after it.
      if (keyOf(w) === focus) opened.letGo();
    },
  });
  // The pane shows the focused card, and any on their way out above it.
  const inPane = [...list, ...putOff].filter((w) => keyOf(w) === focus || leaving.some((l) => keyOf(l.w) === keyOf(w)));

  return (
    <section className={`usage inbox${load.fresh ? " is-loaded" : ""}`} aria-labelledby="inbox-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        {listAway && (
          <button className="icon-btn inbox-list-btn" onClick={showList} aria-label="Show the Inbox" title="Show the Inbox (⌘B)">
            <PanelGlyph />
          </button>
        )}
        <h1 id="inbox-title" className="inbox-title" ref={title} tabIndex={-1} data-tauri-drag-region>
          Decisions
        </h1>
        {run.length + going.length > 0 && (
          <span className="inbox-tally" title="Answered one after another, here or in a thread">
            <RollingNumber value={run.length + going.length} /> answered
          </span>
        )}
        {load.phase === "content" && live.length > 0 && !finished && (
          <InboxStrip
            step={step}
            open={listOpen}
            onOpen={setListOpen}
            // A button pressed twice shouldn't answer the card it brought up.
            onGo={(k, stepped) => moveTo(k, stepped ? Date.now() : undefined)}
            title={waitingLine(shown.length, shown.filter((w) => w.prompt).length, putOff.length)}
          />
        )}
        <div className="usage-controls">
          {(ready.length > 1 || sendingAll) && (
            <button className="btn" disabled={sendingAll} onClick={askSendAll} title="Send every card's answer at once (⇧↵), after a look at what each says">
              {sendingAll ? "Sending…" : `Send ${ready.length} answers`}
            </button>
          )}
          {live.length > 0 && !finished && <InboxKeys />}
          <button className="btn" onClick={() => setState({ view: "sessions" })}>
            Done
          </button>
        </div>
      </header>
      <div className={`usage-body inbox-body${listOpen ? " is-list-open" : ""}`} aria-busy={load.phase !== "content" || undefined}>
        {load.phase !== "content" && <div className="inbox-pending"><Pending phase={load.phase} rows={5} /></div>}
        {load.phase === "content" && live.length > 0 && !finished && (
          <Trail
            run={run}
            going={going}
            marks={live.map((w) => {
              const k = keyOf(w);
              const out = outOf(w.agent.id);
              return { key: k, agent: w.agent.id, title: `${w.agent.name}: ${firstQuestion(w.card)?.text ?? "a prompt in its terminal"}`, is: out?.key === k && (out.phase === "failed" || out.phase === "unknown") ? "lost" : ready.some((r) => keyOf(r.w) === k) ? "ready" : "" };
            })}
            at={focus}
            onGo={(k) => moveTo(k, Date.now())}
          />
        )}
        {listOpen && <div className="inbox-shade" onMouseDown={() => setListOpen(false)} />}
        {/* With nothing left there's no count to hold it. */}
        {listOpen && finished && <CloseOnEsc onClose={() => setListOpen(false)} />}
        {load.phase === "content" && (
          <InboxRail
            rail={rail}
            open={list.filter((w) => !leaving.some((l) => keyOf(l.w) === keyOf(w)))}
            putOff={putOff.filter((w) => !leaving.some((l) => keyOf(l.w) === keyOf(w)))}
            focus={focus}
            later={later}
            held={heldKey}
            answerOf={answerOf}
            onPick={(k) => moveTo(k)}
            onChosen={() => setListOpen(false)}
            answered={finished && !inPane.length}
            recommendable={recommendable.length}
            onPickRecommended={pickRecommended}
          />
        )}
        <div className="inbox-pane" ref={pane} data-way={last.current.way || undefined}>
          {step.at >= 0 && <Behind next={behind} onGo={(k) => moveTo(k, Date.now())} />}
          {inPane.map((w) => {
            const k = keyOf(w);
            const isLeaving = leaving.some((l) => keyOf(l.w) === k);
            const wt = state.worktrees[w.agent.worktree_id];
            const project = projectLine(state, w);
            const branch = wt ? treeName(wt) : "";
            const keys = keysFor(w);
            // By thread, not by reply, so its next card keeps the caret; not
            // while the one before is still on its way out, nor a terminal's.
            const box = w.prompt || leaving.some((l) => sameBox(l.w, w) && keyOf(l.w) !== k) ? k : `n:${w.agent.id}`;
            return w.prompt ? (
              <PromptItem key={box} waiting={w} project={project} branch={branch} root={wt?.path ?? ""} keys={keys} onFocus={() => goTo(k)} onAsk={(ask) => (opened.asks(ask), typing.check())} />
            ) : (
              <InboxItem
                key={box}
                keys={keys}
                onFocus={() => goTo(k)}
                waiting={w as Waiting & { card: Card }}
                project={project}
                branch={branch}
                root={wt?.path ?? ""}
                leaving={isLeaving}
                answer={answerOf(w)}
                onAnswer={(f) => setAnswer(w.agent.id, (a) => f(onLeadCard(w, a)))}
                checkFresh={(a) => changedSince(w, a)}
                onHeldBack={(stale) => heldBack(w, stale)}
                onMovedOn={() => movedOn(w)}
                claim={() => claim(k)}
                release={() => release(k)}
                onSendAll={askSendAll}
                out={outOf(w.agent.id)?.key === k ? outOf(w.agent.id) : undefined}
                onDeliver={(a, text, late) => {
                  void deliver(w, a, text, late);
                  // Words that answer none of a lead's questions leave its card up.
                  if (!outOf(w.agent.id)?.stays) setLeaving((ls) => [...ls, { w, at: all.findIndex((x) => keyOf(x) === k), out: true }]);
                }}
                onSent={(animate) => {
                  const idx = all.findIndex((x) => keyOf(x) === k);
                  if (animate) setLeaving((ls) => [...ls, { w, at: idx }]);
                  else {
                    setSent((s) => new Set(s).add(k));
                    forget(w);
                  }
                }}
                onGone={() => {
                  // An answer's picks and words are kept till its thread has it.
                  if (!leaving.some((l) => l.out && keyOf(l.w) === k)) {
                    forget(w);
                    setSent((s) => new Set(s).add(k));
                  }
                  setLeaving((ls) => ls.filter((l) => keyOf(l.w) !== k));
                }}
              />
            );
          })}
          {found !== null && finished && !inPane.length && (
            <InboxDone later={putOff.length} next={putOff.map((w) => later.until(keyOf(w))!).sort()[0]} onLater={() => putOff[0] && goTo(keyOf(putOff[0]))} resolved={resolved.length} run={run} onResolved={() => setListOpen(true)} lost={missing.length > 0} />
          )}
        </div>
        {found !== null && <Moving waiting={found} missing={missing} />}
      </div>
      {listed && (
        <SendAllDialog
          rows={listed.map((r) => ({
            key: keyOf(r.w),
            name: r.w.agent.name,
            project: state.projects[state.worktrees[r.w.agent.worktree_id]?.project_id ?? ""]?.name ?? "",
            lines: r.lines,
            gone: !still(r),
          }))}
          onClose={() => setListed(null)}
          onSend={(keys) => {
            setListed(null);
            void sendAll(listed.filter((r) => still(r) && keys.includes(keyOf(r.w))));
          }}
        />
      )}
    </section>
  );
}

/** The sidebar's way in, beside Ideas. */
export function InboxEntry() {
  const state = useAppState();
  const on = state.view === "inbox";
  const { now, off } = useWaitingNow();
  const count = now?.length ?? null;
  return (
    <button
      className={`side-stat${count ? " is-hot" : " is-zero"}${on ? " is-on" : ""}`}
      onClick={() => setState({ view: on ? "sessions" : "inbox" })}
      title={`Decisions: ${count === null ? "" : `${count || "none"} waiting. ${offWords(off.length)}`}Every thread waiting on you to decide something or answer its terminal, to answer from one place (⌥⌘J)`}
    >
      <span className="side-stat-top">
        <ForkGlyph />
        {!!count && <span className="side-stat-badge" aria-hidden />}
      </span>
      {/* A dash while the threads are first read. */}
      <span className="side-stat-value">{count ?? "–"}</span>
      <span className="side-stat-label">Decisions</span>
    </button>
  );
}
