// The thread as something to read: your prompts, the agent's replies set as
// prose or cards, and the work between them folded to a line each. Replies
// go in from the box at the bottom. This file puts the parts together; each
// part is a file of its own in this folder.
import { FluidPins } from "../FluidPins";
import { FluidDesk } from "../FluidDesk";
import { useLook } from "../FluidTrial";
import { archiveItem } from "../../nebula/itemActions";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flash, sameFields, useStore } from "../../nebula/store";
import { actOf, doingLine, failedStep, heldAtPrompt, liveStep, type Entry } from "../../nebula/transcript";
import { turnWork, workedLine } from "../../nebula/readerTurns";
import { readDetailOf, readOpens, workShown } from "../../nebula/readDetail";
import { dividers } from "../../nebula/chatTime";
import { colorOf, hueOf } from "../../nebula/projectIcons";
import { entryPlan, openTodos, replayPlans } from "../../nebula/readerTodos";
import { subagentsRunning, turnStart } from "../../nebula/subagents";
import { setCheckIn, useCheckIn } from "../../nebula/checkinRunner";
import { useLanded } from "../../nebula/prwatch";
import { answerText, pointerText, readCard, replyQuote } from "../../nebula/replycard";
import { useAlong } from "../blocks/useAlong";
import { messageAfter, turnsOf } from "../../nebula/replyPassage";
import { withoutAdded } from "../../nebula/addedLines";
import { messageQuote, quotedText } from "../../nebula/messageQuote";
import { readAt, readPlan } from "../../nebula/readmark";
import { readingAt } from "../../nebula/readingPosition";
import { saveMoment } from "../../nebula/moments";
import { stepOf } from "../../nebula/command";
import { endRun } from "../../nebula/shellruns";
import { picturesIn } from "../../nebula/drafts";
import { withPastes } from "../../nebula/pastes";
import { leavingProject } from "../../nebula/question";
import { arrivalMotion, arrivalPhase } from "../../nebula/arrival";
import { replyNext } from "../../nebula/glide";
import type { Agent } from "../../nebula/types";
import type { Choice, Question } from "../../nebula/screen";
import { Compacting } from "./Compacting";
import { ContinueOffers } from "./LimitCard";
import { ReaderFind } from "../ReaderFind";
import { BackToPlace } from "./BackToPlace";
import { useFind } from "./useFind";
import { Sending, Working, onPhone, reducedMotion, useReducedMotion } from "../ReaderArrival";
import { useGlide } from "../useGlide";
import { EarlierTurns, useUnfold } from "../useUnfold";
import "../chatBubbles.css";
import { Where } from "./Md";
import { LinkPeek } from "./Media";
import { DockedTodos } from "./Steps";
import { StepSource } from "./StepOutput";
import { useTurnFiles } from "./Diffs";
import { TurnRail, previewOf } from "./TurnRail";
import { saveNote, useShip } from "./replyActions";
import { OpenDecisions } from "./OpenDecisions";
import { TeamRoster } from "./TeamRoster";
import { SubagentSheet, useSheets } from "./Subagents";
import { Actions, useActions, type RowProps } from "./ReaderRows";
import { AboutSelection } from "./HoverTools";
import { RowList } from "./RowList";
import { useEarlierSteps } from "./EarlierSteps";
import { useAway, useNewRows } from "./useNewRows";
import { useTurnLeave } from "./useTurnLeave";
import { useDockInset } from "./useDockInset";
import { ThreadTeam } from "./ThreadTeam";
import { Composer, useDraft, type Pointed } from "./Composer";
import { CatchUp } from "./CatchUp";
import { NextChips, useSuggestions } from "./NextChips";
import { nextInBox } from "../../nebula/nextprompts";
import { QueueList } from "./Queue";
import { useReply } from "./useReply";
import { useSelected } from "./useSelected";
import { useTranscriptRead } from "./useTranscript";
import { useReaderScroll } from "./useReaderScroll";
import { useReaderKeys } from "./useReaderKeys";
import { NO_TAPS, useDecisions } from "./useDecisions";
import { openedBySendNext, useOutbox, useSend } from "./useSend";
import { ReadError, ReaderWhere } from "./ReadState";
import { readerState } from "./readerState";
import { OfflineCard, useSendGate } from "./OfflineCard";

const NO_ENTRIES: Entry[] = [];

export function Reader({
  agent,
  root,
  onTerminal,
  question, studio,
  onPick,
}: {
  agent: Agent;
  root: string;
  onTerminal: () => void;
  question: Question | null;
  studio?: boolean;
  onPick: (c: Choice) => void;
}) {
  const look = useLook();
  const read = useTranscriptRead(agent);
  const t = read.t;
  const entries = t?.entries ?? NO_ENTRIES;
  const s = useStore((st) => readerState(st, agent), sameFields);
  const { prefs, queue } = s;
  const opens = readOpens(readDetailOf(prefs, agent.id)); // Normal, Thinking or Verbose: what starts open.
  const rootPath = root.replace(/\/+$/, "");
  // The project guard's ask (S32): a thread about to leave its project.
  const leaving = question ? leavingProject(question) : null;
  // Its turn is over and only subagents are out: it reads what you send now,
  // as its terminal would, though the daemon still says running.
  const turnEndedAt = t?.turnEndedAt ?? null;
  const atPrompt = heldAtPrompt(agent, turnEndedAt);
  // Every picture the thread shows, in order, for the preview to step
  // through; the same list while the same pictures, so replies don't redraw.
  const pictures = useMemo(
    () => [...new Set(entries.flatMap((e) => {
      const named = e.kind === "claude" ? readCard(e.text).images : e.kind === "you" ? picturesIn(e.text).map((p) => p.path) : [];
      return e.images ? [...named, ...e.images] : named;
    }))],
    [entries],
  );
  const gallery = useMemo(() => pictures, [pictures.join("\n")]);
  const thread = `${agent.id}:${agent.session_id}`;
  const where = useMemo(() => ({ from: agent.id, thread, root, prUrl: s.prUrl, turnEndedAt, gallery }), [agent.id, thread, root, s.prUrl, turnEndedAt, gallery]);
  const bubbles = prefs.chatBubbles !== false;
  // Where you were reading it last time, if not at the end.
  const [place] = useState(() => readingAt(thread));
  const away = useAway();
  const scroll = useReaderScroll({ agentId: agent.id, thread, entries: t?.entries, bubbles, away, place });
  const { scroller } = scroll;
  // Entries there when the thread opened sit still; later ones arrive.
  const known = useRef<number | null>(null);
  if (t && known.current === null) known.current = entries.length ? entries[entries.length - 1].n : -1;
  const fresh = (e: Entry) => known.current !== null && e.n > known.current;
  // Where you'd read to last time, and what that makes of the thread as it
  // opened: a line where the new part starts, earlier turns folded away
  // (not the one you were reading in, when nothing's new).
  const plan = useRef<ReturnType<typeof readPlan> | null>(null);
  if (t && !plan.current) {
    const seen = readAt(agent.id);
    const p = readPlan(entries, seen?.n ?? null, 2, seen?.size ?? null);
    plan.current = p.unread === null && place && p.foldTo !== null && place.n < p.foldTo ? { ...p, foldTo: null } : p;
  }
  // They come in as you scroll up to them.
  const { foldTo, turns: foldedTurns, unfold, unfoldHere, setUnfolded, reach } = useUnfold({ ...scroll, entries, plan: plan.current });
  const box = useRef<HTMLTextAreaElement>(null);
  const d = useDraft(agent, box);
  const { draft, setDraft } = d;
  // Its pastes, history, steering and permission prompts (useReply.ts).
  const reply = useReply({ agent, thread, entries, d, box, question, onPick, atPrompt, queue });
  // At a usage limit you can still write: the queue holds it until there's room.
  const waiting = agent.status === "needs_feedback" && !(s.limited && !question);
  const dec = useDecisions(entries, thread, draft, setDraft, queue, prefs.preselectRecommended === true);
  const { latest, latestCard } = dec;
  // A command run outside any turn: the status won't say, so this does.
  const run = s.runs?.[0];
  const runStep = useMemo(() => (run ? ({ tool: "Bash", target: run.command, ok: null } as const) : null), [run]);
  // The step under way, said as what it's doing; its kind and the run's
  // failed steps are for the working cat.
  const { doing, act: acting, failed } = useMemo(() => {
    const last = entries[entries.length - 1];
    const live = liveStep(entries, !!run);
    return {
      doing: live ? doingLine(live) : null,
      act: live ? actOf(live) : null,
      failed: last?.kind === "steps" ? last.steps.filter(failedStep).length : 0,
    };
  }, [entries, !!run]);
  useEffect(() => {
    for (const r of s.runs ?? []) {
      const step = stepOf(r, entries);
      if (!step) continue;
      endRun(agent.id, r);
      if (step.ok === null) flash("It's still going in the background. The Terminal view has it.", 6000);
    }
  }, [s.runs, entries, agent.id]);
  // The PRs the latest reply's verdict waits on, once they've all landed.
  const prsLanded = useLanded(s.wt?.path, latestCard?.verdict ?? null);
  // Status cards asked for on their own while it says something's running.
  const checkIn = useCheckIn(agent, latestCard?.verdict, dec.latestEntry?.at ?? null);
  const finished = agent.status === "finished" && !agent.archived;
  // Opening the Read view from its switch puts you in the thread, so ⌘F and ⌘↑ work at once; a box
  // you're typing in keeps its focus, and so does the focused card when this one opens beside it.
  useEffect(() => {
    // Come here with Send & next: straight into the reply box.
    if (openedBySendNext()) {
      // A frame on: the terminal behind takes focus as it attaches.
      if (box.current) return void requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
    }
    const at = document.activeElement;
    if ((!at || at === document.body || at.closest(".band-tabs")) && !scroller.current?.closest(".canvas:not(.is-lone) .card:not(.is-focused)"))
      scroller.current?.focus({ preventScroll: true });
  }, []);
  const find = useFind({ agentId: agent.id, entries: t?.entries, foldTo, setUnfolded, scroll });
  const { finding } = find;
  const readerEl = useRef<HTMLDivElement>(null);
  const dockEl = useRef<HTMLDivElement>(null);
  useDockInset(readerEl, dockEl, scroller);
  const turns = useMemo(() => turnsOf(entries), [entries]);
  // The latest todo list, over the reply box while some of it is left.
  const plans = useMemo(() => replayPlans(entries), [entries]);
  const docked = useMemo(() => openTodos(entries, plans), [entries, plans]);
  // Subagents: how they're going reads off the thread's own status, and one
  // opens in a sheet over the pane (one it sent opens over that, with Back).
  const subsRunning = subagentsRunning(agent.status);
  const turnFrom = useMemo(() => turnStart(entries), [entries]);
  const sheets = useSheets(thread, agent.session_id ?? "", entries, subsRunning, turnFrom);
  // What the rail's hover card says of a turn: its prompt and last reply.
  const turnPreview = (n: number) => previewOf(entries, n);
  // A finished turn's work folds behind "Worked for 2m 10s", unless it
  // changed files or opened a PR; a click opens or folds it either way.
  const { live: lastLive, ...out } = useOutbox(thread, entries, (agent.status === "running" && !atPrompt) || !!s.runs?.length);
  const work = useMemo(() => turnWork(entries, lastLive), [entries, lastLive]);
  const [turnOpen, setTurnOpen] = useState<Record<number, boolean>>({});
  // Chat bubbles (S101, on unless off): your messages in the project's tint,
  // and the time as a divider only where time has passed.
  const hue = s.home ? (colorOf(s.home, prefs.projectColors) ?? hueOf(s.home.name)) : hueOf(agent.name);
  const still = useReducedMotion();
  const timeDividers = useMemo(() => dividers((bubbles ? entries.filter((e) => e.kind === "you" || e.kind === "claude") : []).map((e) => ({ key: e.n, at: e.at }))), [bubbles, entries]);
  // What each finished turn changed, shown after its last reply.
  const turnFiles = useTurnFiles(work, entries, rootPath, agent.session_id ?? "");
  // And the PRs it opened, after those.
  const turnPrs = useMemo(() => new Map([...work.values()].filter((w) => w.ended && w.prs.length).map((w) => [w.reply, w.prs])), [work]);
  const stepSource = useMemo(() => ({ session: agent.session_id ?? "", kind: agent.kind }), [agent.session_id, agent.kind]);
  const unread = plan.current?.unread ?? null;
  const folded = useMemo(() => {
    const out = new Set<number>();
    if (finding) return out;
    for (const w of work.values()) if (!(turnOpen[w.prompt] ?? workShown(w, unread, opens))) w.work.forEach((n) => out.add(n));
    return out;
  }, [work, turnOpen, unread, finding, opens]);
  // The turn under way's earlier runs of steps, behind one line (EarlierSteps.tsx).
  const earlier = useEarlierSteps({ entries, live: lastLive && !finding, opens, folded, scroller, setTop: scroll.setTop });
  // A turn's work folding away as you watch is drawn a moment longer.
  const leaves = useTurnLeave(entries, lastLive, work, turnOpen, unread, opens);
  // (Opened again mid-fade, it just stays.)
  const going = useMemo(() => new Set([...leaves].filter((n) => folded.has(n))), [leaves, folded]);
  const shown = useMemo(() => entries.filter((e) => (foldTo === null || e.n >= foldTo) && (e.images?.length || (!earlier.hidden.has(e.n) && (!folded.has(e.n) || going.has(e.n))))), [entries, foldTo, folded, going, earlier.hidden]);
  // The New line, over the first row shown from where it starts.
  const mark = useNewRows(t?.entries, unread, away, readerEl);
  const markAt = mark ? (shown.find((e) => e.n >= mark.n && !going.has(e.n))?.n ?? null) : null;
  useEffect(scroll.findActiveTurn, [t?.entries, folded, foldTo]);
  // What you might send next, offered as chips under the latest reply.
  const next = useSuggestions(agent, rootPath, thread, dec.latestEntry, entries, prefs);
  const ship = useShip(s.git, s.wt, agent, turnEndedAt);
  const showReply = (n: number, which = ".rd-reply") => {
    if (foldTo !== null && n < foldTo) unfoldHere();
    // After the fold opens, if it had to.
    requestAnimationFrame(() => {
      const el = scroller.current?.querySelector<HTMLElement>(`${which}[data-n="${n}"]`);
      if (!el) return;
      scroll.leavePlace();
      scroll.leaveEnd();
      el.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      el.classList.remove("is-flash");
      void el.offsetWidth;
      el.classList.add("is-flash");
    });
  };
  // "Point at this": a reply you want looked at, with a screenshot of how it
  // showed, sent along with whatever you say about it.
  const [pointed, setPointed] = useState<Pointed | null>(null);
  // Text selected in a reply, offered as "Reply about this" beside it.
  const { selected, setSelected, readSelection } = useSelected(scroller);
  const [pointing, setPointing] = useState<number | null>(null);
  const recommended = !draft && !answerText(dec.picks, "") && !pointed && !dec.showQueued ? answerText(dec.recommended, "") : "";
  const said = withPastes(answerText(dec.picks, draft), reply.pastes.list);
  // What answers the latest reply but isn't in the thread yet: on its way, or queued.
  const onItsWay = [out.outbox && out.landedN === undefined && out.outbox.after >= dec.latest ? out.outbox.text : "", ...(queue ?? []).map((q) => q.text)].filter(Boolean).join("\n\n") || null;
  const typed = pointed && said ? (pointed.passage ? quotedText(pointed.quote, said, pointed.mine) : pointerText(pointed.quote, pointed.shot, said)) : pointed ? "" : said;
  const along = useAlong(`${thread}:${dec.latest}`, dec.latestCard, onItsWay, typed);
  const outgoing = pointed && !typed ? "" : [typed, along.text].filter(Boolean).join("\n\n");
  const point = async (e: Entry) => {
    if (pointing !== null) return;
    setPointing(e.n);
    const saved = await saveMoment().catch(() => null);
    setPointing(null);
    if (saved?.noScreenshot) flash(saved.noScreenshot, 6000);
    setPointed({ entry: e.n, quote: reply.clean(replyQuote(e.text)), shot: saved && !saved.noScreenshot ? `${saved.dir}/screenshot.png` : null });
    box.current?.focus();
  };
  // A passage selected in a reply, or a whole message's start (Reply on its
  // hover toolbar), quoted in the box.
  const quote = (entry: number, text: string, mine?: boolean) => {
    setPointed({ entry, quote: reply.clean(text), shot: null, passage: true, mine });
    box.current?.focus();
  };
  // Sending, and Send & next (useSend.ts); the glide takes your message from the box.
  const glideRef = useRef<ReturnType<typeof useGlide> | null>(null);
  const { outbox, landedN, nextUp, goNext, send, sendNow, sendAll } = useSend({
    agent,
    out,
    entries,
    turnEndedAt,
    waiting,
    outgoing,
    typed,
    along,
    d,
    dec,
    pointed,
    setPointed,
    box,
    pastes: reply.pastes,
    queue,
    follow: () => (scroll.leaveForEnd(), scroll.follow()),
    morphFrom: (el) => glideRef.current?.morphFrom(el),
    showReply,
  });
  const landed = landedN !== undefined;
  // The first next prompt waits in the empty box, as Orca shows its one; the chips offer the rest.
  const offer = nextInBox(next && !run && !draft && !(outbox && !landed) && !queue?.length ? next : null, !recommended && !pointed && !answerText(dec.picks, "") && !dec.showQueued);
  const putNext = (p: string) => (setDraft(p), requestAnimationFrame(() => (box.current?.focus(), box.current?.setSelectionRange(p.length, p.length))));
  // Where the reply to your last message is: Seen under it, the pill's word.
  const arrival = useMemo(
    () => arrivalPhase(entries, atPrompt ? "finished" : agent.status, outbox && { after: outbox.after, at: outbox.at, delivered: outbox.sent }),
    [entries, atPrompt, agent.status, outbox],
  );
  // With chat bubbles, rows glide to their places on a spring (S109),
  // measured when what's in the column changes.
  const glide = useGlide(scroller, scroll.pin, bubbles && !still && !onPhone(), agent.id, [t?.entries, shown, outbox, queue?.length, arrival, !!run]);
  glideRef.current = glide;
  const gate = useSendGate(agent, atPrompt, queue?.length ?? 0);
  useReaderKeys({
    agent,
    reader: readerEl,
    scroller,
    box,
    leaveEnd: scroll.leaveEnd,
    sheetOpen: sheets.shown !== null,
    folded: foldTo !== null,
    waiting,
    finder: find.box,
    closeFind: () => find.close(true),
    find: find.open,
    unfold,
    unfoldAll: () => (scroll.leavePlace(), setUnfolded(true)),
    toBottom: scroll.toBottom,
    send: () => (gate.blocked ? goNext() : void send(!!nextUp)),
    goNext,
  });
  // What the rows ask of the Read view, as one object that stays put.
  const actions = useActions({
    pick: dec.pick,
    say: (text: string) => void send(false, undefined, text),
    confirm: () => void send(false),
    close: () => archiveItem(agent, "Closed"),
    toggleCheckIn: () => setCheckIn(agent.id, !checkIn.on),
    saveNote: (text: string) => void saveNote(agent, text),
    point: (e: Entry) => void point(e),
    quote: (e: Entry) => quote(e.n, messageQuote(e.kind === "you" ? withoutAdded(e.text) : e.text), e.kind === "you"),
    toggleTurn: (prompt: number, open: boolean) => setTurnOpen((was) => ({ ...was, [prompt]: open })),
    openAgent: sheets.open,
  });
  const checkInView = useMemo(() => ({ on: checkIn.on, next: checkIn.next, toggle: actions.toggleCheckIn }), [checkIn.on, checkIn.next]);
  const saidAfter = useMemo(() => messageAfter(entries), [entries]);
  const lastN = entries.length ? entries[entries.length - 1].n : -1;
  // Each row's props, kept to what it shows, so a row that didn't change
  // isn't drawn again (ReaderRows.tsx).
  const rowOf = (e: Entry): RowProps => {
    const base = {
      entry: e,
      imagesOnly: !!e.images?.length && (folded.has(e.n) || earlier.hidden.has(e.n)),
      agentId: agent.id,
      root: rootPath,
      fresh: fresh(e),
      bubbles,
      mark: e.n === markAt ? mark!.label : null,
      divider: timeDividers.get(e.n) ?? null,
      files: turnFiles.get(e.n) ?? null,
      prs: turnPrs.get(e.n) ?? null,
      answered: reply.answeredAt.get(e.n) ?? null,
    };
    if (e.kind === "you") {
      const w = work.get(e.n);
      return {
        ...base,
        glide: e.n === landedN ? `sent-${outbox!.at}` : undefined,
        // Only the message it's under: the time changing doesn't redraw the rest.
        ...(bubbles && arrival.seen && e.n === arrival.message ? { seen: true, seenSince: arrival.since } : { seen: false, seenSince: null }),
        worked: w?.ended ? { line: workedLine(w), open: !w.work.some((n) => folded.has(n)) } : null,
      };
    }
    if (e.kind === "claude") {
      const isLatest = e.n === latest;
      return {
        ...base,
        said: saidAfter.get(e.n) ?? (isLatest ? onItsWay : null),
        inBox: isLatest && /My answers/.test(draft) ? draft : "",
        live: isLatest && !waiting,
        sent: !isLatest || dec.showQueued,
        picks: !isLatest ? dec.answered[e.n] : dec.showQueued ? dec.queued.picks : dec.shown,
        closable: isLatest && finished,
        landed: isLatest ? prsLanded : null,
        checkIn: isLatest && finished ? checkInView : null,
        ship: isLatest && !waiting ? ship : null,
        thread: isLatest ? dec.latestThread : undefined,
        marks: dec.revs.get(e.n),
        changed: isLatest ? dec.changedNow : undefined,
        flashKey: isLatest ? dec.changed.flash : 0,
        pointed: pointed?.entry === e.n,
        pointing: pointing === e.n,
        pointBusy: pointing !== null,
        waiting,
        notesFolder: prefs.notesFolder,
      };
    }
    if (e.kind === "steps")
      return {
        ...base,
        stepsLive: lastLive && e.n === lastN,
        stepSaid: lastLive && e.n === lastN && doing !== null,
        plan: entryPlan(e, plans),
        subsRunning,
        thisTurn: e.n > turnFrom,
        opens: agent.kind !== "codex",
      };
    if (e.kind === "summary") return { ...base, compaction: t?.compactions?.find((c) => c.n === e.n) ?? null };
    return base;
  };
  const view = read.view;
  const ready = view.kind === "ready" && t;
  return (
    <Where.Provider value={where}>
      <Actions.Provider value={actions}>
        <FluidPins enabled={studio}>
        <div
          ref={readerEl} data-studio={studio ? look.side : undefined}
          className={`reader${prefs.readerText ? ` is-text-${prefs.readerText}` : ""}${prefs.readerWidth === "wide" ? " is-wide" : ""}${bubbles ? " is-bubbles" : ""}`}
          style={{ ...(bubbles && { "--rd-hue": hue, ...arrivalMotion(still) }), ...(studio && { "--fs-work": look.work + "%" }) } as CSSProperties}
        >
          {studio && <FluidDesk agent={agent} root={rootPath} entries={entries} plans={plans} changes={turnFiles} draft={draft} inert={sheets.shown !== null} />}
          {/* Out of reach under a subagent's sheet, still in view. */}
          <div className="rd-under" inert={sheets.shown !== null}>
            {finding && <ReaderFind find={find} scroll={scroll} version={t?.entries} />}
            {scroll.left && !finding && <BackToPlace onBack={scroll.goBack} onStay={scroll.forgetPlace} />}
            <LinkPeek scroller={scroller} />
            {turns.length >= 3 && <TurnRail turns={turns} active={scroll.activeTurn} preview={turnPreview} onPick={(n) => showReply(n, ".rd-you")} />}
            <div
              className="rd-scroll"
              tabIndex={-1}
              ref={scroller}
              role="log"
              aria-label="Conversation"
              {...scroll.inputs}
              onMouseUp={readSelection}
              onKeyUp={(e) => e.shiftKey && readSelection()}
              onScroll={(e) => {
                if (selected) setSelected(null);
                scroll.onScroll(e);
                reach();
              }}
              onWheel={(e) => {
                scroll.inputs.onWheel(e);
                if (e.deltaY < 0 && !e.ctrlKey) reach(true);
              }}
            >
              <div className="rd-col">
                <ReaderWhere agent={agent} />
                {view.kind === "loading" ? (
                  view.cue && <p className="rd-note">Reading the thread…</p>
                ) : view.kind === "error" ? (
                  <ReadError reason={view.reason} retrying={read.retrying} onRetry={read.retry} />
                ) : view.kind === "empty" || !ready ? (
                  <p className="rd-note">{view.kind === "empty" ? view.line : ""}</p>
                ) : (
                  <>
                    {t.dropped > 0 && <p className="rd-note">Earlier messages aren't shown; the terminal has them.</p>}
                    {foldTo !== null && <EarlierTurns turns={foldedTurns} onOpen={unfold} />}
                    <StepSource.Provider value={agent.session_id ? stepSource : null}>
                      <RowList shown={shown} leaving={going} rowOf={rowOf} fold={earlier.fold} opens={opens} />
                    </StepSource.Provider>
                    <Compacting agent={agent} known={t.compactions?.length ?? 0} />
                    {outbox && !landed && <Sending out={outbox} agent={agent} />}
                    <QueueList
                      agent={agent}
                      queue={queue ?? []}
                      atPrompt={atPrompt}
                      working={reply.working}
                      interrupts={reply.interrupts}
                      root={root}
                      lit={reply.lit}
                      onSendNow={(q, how) => void sendNow(q, how)}
                      onSendAll={(how) => void sendAll(how)}
                      onEditAway={(text) => setDraft(draft.trim() ? `${text}\n\n${draft}` : text)}
                    />
                    {offer.chips && <NextChips prompts={offer.chips} onChoose={putNext} />}
                    {view.note && (
                      <p className="rd-note rd-read-note" role="status">
                        {view.note}
                      </p>
                    )}
                    <Working
                      show={(agent.status === "running" && !(atPrompt && agent.kind === "codex")) || !!run}
                      bubbles={bubbles}
                      grows={replyNext(arrival, entries)}
                      arrival={arrival}
                      since={run?.at ?? agent.status_changed_at}
                      title={run?.command}
                      text={atPrompt && !run ? "Agents are working in the background. You can keep talking." : (doing ?? (runStep ? doingLine(runStep) : null))}
                    />
                  </>
                )}
              </div>
              {selected && <AboutSelection at={selected} onQuote={quote} onDone={() => setSelected(null)} />}
              {scroll.behind && (
                <div className="rd-latest-at">
                  <button className="rd-latest" onClick={() => scroll.toBottom("smooth")}>
                    ↓ Jump to latest
                  </button>
                </div>
              )}
            </div>
            <div className="sr-only" aria-live="polite">
              {mark && "New messages arrived while you were away"}
            </div>
            {/* Over the foot of the thread, which scrolls on behind it. */}
            <div className="rd-dock" ref={dockEl}>
              {ready && entries.length > 0 && <CatchUp hidden={waiting} agent={agent} entries={entries} queue={queue} turnEndedAt={turnEndedAt} />}
              {!waiting && docked && <DockedTodos todos={docked} />}
              {!waiting && <TeamRoster agent={agent} />}
              {!waiting && dec.undecided.length > 0 && (
                <OpenDecisions
                  open={dec.undecided}
                  onShow={showReply}
                  onAnswer={(u, n, letter) => {
                    const line = `About your reply that starts "${u.quote}": ${answerText({ [n]: letter }, "")}`;
                    setDraft(draft.trim() ? `${draft.trimEnd()}\n${line}` : line);
                    box.current?.focus();
                  }}
                  onDismiss={dec.dismiss}
                />
              )}
              {ready && !waiting && !gate.lost && (
                <ContinueOffers
                  agent={agent}
                  limit={t.limit}
                  lastKind={entries[entries.length - 1]?.kind}
                  queue={queue}
                  draft={draft}
                  sending={!!outbox && !landed}
                  atPrompt={atPrompt}
                  turnEndedAt={turnEndedAt}
                />
              )}
              {gate.lost && <OfflineCard {...gate.lost} />}
              {prefs.pet !== false && !gate.lost && <ThreadTeam entries={entries} running={subsRunning} turnFrom={turnFrom} open={sheets.open}
                name={agent.kind === "custom" ? agent.name : agent.kind.replace("_", "")} busy={lastLive} needs={agent.status === "needs_feedback"}
                act={acting ?? (runStep && actOf(runStep))} what={doing ?? run?.command ?? ""} failed={failed} />}
              <Composer
                agent={agent}
                root={root}
                box={box}
                d={d}
                question={question}
                leaving={leaving}
                onChoice={reply.onChoice}
                onDecline={reply.onDecline}
                onTerminal={onTerminal}
                waiting={waiting}
                nextName={nextUp?.agent.name ?? null}
                goNext={goNext}
                pointed={pointed}
                unpoint={() => setPointed(null)}
                tappedText={answerText(dec.picks, "")}
                along={along}
                clearTaps={() => dec.setTapped(NO_TAPS)}
                ghost={recommended || offer.ghost}
                takeGhost={() => (recommended ? dec.tap(dec.recommended) : putNext(offer.ghost))}
                outgoing={outgoing}
                gate={gate}
                atPrompt={atPrompt}
                messageTo={bubbles ? (s.home?.name ?? agent.name) : null}
                send={(thenNext, how) => void send(thenNext, how)}
                context={t?.context}
                history={reply.history}
                pastes={reply.pastes}
                working={reply.working}
                interrupts={reply.interrupts}
                head={queue?.[0] ?? null}
                sendHead={(how) => queue?.[0] && void sendNow(queue[0], how)}
                onLit={reply.setLit}
              />
            </div>
          </div>
          {sheets.shown && (
            <SubagentSheet
              key={sheets.count}
              sub={sheets.shown}
              session={agent.session_id ?? ""}
              root={rootPath}
              running={subsRunning}
              back={sheets.parent}
              onBack={sheets.back}
              onClose={sheets.close}
            />
          )}
        </div>
      </FluidPins>
      </Actions.Provider>
    </Where.Provider>
  );
}
