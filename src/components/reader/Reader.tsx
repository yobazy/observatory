// The thread as something to read: your prompts, the agent's replies set as
// prose or cards, and the work between them folded to a line each. Replies
// go in from the box at the bottom. This file puts the parts together; each
// part is a file of its own in this folder.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { flash, flashSetting, getState, projectOfWorktree, sameFields, useStore, type State } from "../../nebula/store";
import { enqueue, isIdle } from "../../nebula/queue";
import { actOf, doingLine, heldAtPrompt, liveStep, type Entry } from "../../nebula/transcript";
import { plainPreview, turnWork, workShows, workedLine } from "../../nebula/readerTurns";
import { dividers } from "../../nebula/chatTime";
import { colorOf, hueOf } from "../../nebula/projectIcons";
import { entryPlan, openTodos, replayPlans } from "../../nebula/readerTodos";
import { subagentsRunning, turnStart } from "../../nebula/subagents";
import { closeThread } from "../../nebula/verdicts";
import { setCheckIn, useCheckIn } from "../../nebula/checkinRunner";
import { useLanded } from "../../nebula/prwatch";
import { answerText, passageText, pointerText, readCard, replyQuote, turnsOf } from "../../nebula/replycard";
import { noteFor } from "../../nebula/replyNote";
import { readPlan, readTo } from "../../nebula/readmark";
import { saveMoment } from "../../nebula/moments";
import { shipKind } from "../../nebula/git";
import { SHIP_LABEL, shipPrompt, shipWhat } from "../../nebula/actions";
import { stepOf } from "../../nebula/command";
import { endRun } from "../../nebula/shellruns";
import { picturesIn } from "../../nebula/drafts";
import { leavingProject } from "../../nebula/question";
import { arrivalMotion, arrivalPhase } from "../../nebula/arrival";
import { waitingDots } from "../../nebula/glide";
import type { Agent } from "../../nebula/types";
import type { Choice, Question } from "../../nebula/screen";
import { AutoContinueCard } from "../HealthParts";
import { ReaderFind, useLanding } from "../ReaderFind";
import { Sending, WaitingBubble, Working, onPhone, reducedMotion, useReducedMotion } from "../ReaderArrival";
import { useGlide } from "../useGlide";
import { EarlierTurns, useUnfold } from "../useUnfold";
import "../chatBubbles.css";
import { Where } from "./Md";
import { LinkPeek, Pictures } from "./Media";
import type { Ship } from "./Cards";
import { DockedTodos } from "./Steps";
import { useTurnFiles } from "./Diffs";
import { TurnRail } from "./TurnRail";
import { OpenDecisions } from "./OpenDecisions";
import { SubagentSheet, useSheets } from "./Subagents";
import { Actions, EntryRow, useActions, type RowProps } from "./ReaderRows";
import { CatchUp, Composer, NextChips, QueueRows, useDraft, useSuggestions, type Pointed } from "./Composer";
import { useTranscriptRead } from "./useTranscript";
import { useReaderScroll } from "./useReaderScroll";
import { useReaderKeys } from "./useReaderKeys";
import { NO_TAPS, useDecisions } from "./useDecisions";
import { openedBySendNext, useSend } from "./useSend";
import { ReadError, ReaderWhere } from "./ReadState";

const NO_ENTRIES: Entry[] = [];

/** The parts of the app's state the Read view draws from, so it redraws
 *  when they change and not on every change anywhere else. */
function readerState(s: State, agent: Agent) {
  const wt = s.worktrees[agent.worktree_id];
  const pr = Object.values(s.worktrees)
    .filter((w) => w.project_id === wt?.project_id)
    .map((w) => s.prs[w.id])
    .find((p) => p?.kind === "found");
  return {
    wt,
    home: projectOfWorktree(s, agent.worktree_id),
    prUrl: pr?.kind === "found" ? pr.pr.url : null,
    queue: s.queue[agent.id],
    runs: s.shellRuns[agent.id],
    git: s.git[agent.worktree_id],
    prefs: s.prefs,
  };
}

export function Reader({
  agent,
  root,
  onTerminal,
  question,
  onPick,
}: {
  agent: Agent;
  root: string;
  onTerminal: () => void;
  question: Question | null;
  onPick: (c: Choice) => void;
}) {
  const read = useTranscriptRead(agent);
  const t = read.t;
  const entries = t?.entries ?? NO_ENTRIES;
  const s = useStore((st) => readerState(st, agent), sameFields);
  const { prefs, queue } = s;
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
    () => [...new Set(entries.flatMap((e) => (e.kind === "claude" ? readCard(e.text).images : e.kind === "you" ? picturesIn(e.text).map((p) => p.path) : [])))],
    [entries],
  );
  const galleryKey = pictures.join("\n");
  const gallery = useMemo(() => pictures, [galleryKey]);
  const where = useMemo(() => ({ from: agent.id, root, prUrl: s.prUrl, turnEndedAt, gallery }), [agent.id, root, s.prUrl, turnEndedAt, gallery]);
  const bubbles = prefs.chatBubbles !== false;
  const scroll = useReaderScroll(agent.id, t?.entries, bubbles);
  const { scroller, stick } = scroll;
  // Entries there when the thread opened sit still; later ones arrive.
  const known = useRef<number | null>(null);
  if (t && known.current === null) known.current = entries.length ? entries[entries.length - 1].n : -1;
  const fresh = (e: Entry) => known.current !== null && e.n > known.current;
  // Where you'd read to last time, and what that makes of the thread as it
  // opened: a line where the new part starts, earlier turns folded away.
  const plan = useRef<ReturnType<typeof readPlan> | null>(null);
  if (t && !plan.current) plan.current = readPlan(entries, readTo(agent.id));
  const [unfolded, unfold, setUnfolded] = useUnfold(scroller, stick, scroll.lastTop);
  const foldTo = unfolded ? null : (plan.current?.foldTo ?? null);
  const box = useRef<HTMLTextAreaElement>(null);
  const d = useDraft(agent, box);
  const { draft, setDraft } = d;
  const waiting = agent.status === "needs_feedback";
  const thread = `${agent.id}:${agent.session_id}`;
  const dec = useDecisions(entries, thread, draft, setDraft, queue);
  const { latest, latestCard } = dec;
  // A command run outside any turn: the status won't say, so this does.
  const run = s.runs?.[0];
  const runStep = useMemo(() => (run ? ({ tool: "Bash", target: run.command, ok: null } as const) : null), [run]);
  // The step under way, said as what it's doing; its kind and the run's
  // failed steps are for the cat on the working line.
  const { doing, act: acting, failed } = useMemo(() => {
    const last = entries[entries.length - 1];
    const live = liveStep(entries, !!run);
    return {
      doing: live ? doingLine(live) : null,
      act: live ? actOf(live) : null,
      failed: last?.kind === "steps" ? last.steps.filter((x) => x.ok === false).length : 0,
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
  const [finding, setFinding] = useState(false);
  const landing = useLanding(agent.id, t?.entries, foldTo, setUnfolded, setFinding);
  const readerEl = useRef<HTMLDivElement>(null);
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
  const turnPreview = (n: number) => {
    const at = entries.findIndex((e) => e.n === n);
    const next = entries.findIndex((e, i) => i > at && e.kind === "you");
    const reply = entries
      .slice(at + 1, next < 0 ? undefined : next)
      .filter((e) => e.kind === "claude")
      .pop();
    const card = reply ? readCard(reply.text) : null;
    return {
      prompt: plainPreview(entries[at]?.text ?? ""),
      reply: reply ? plainPreview(card?.headline ? `${card.headline} ${card.body}` : reply.text) : "",
    };
  };
  // A finished turn's work folds behind "Worked for 2m 10s", unless it
  // changed files or opened a PR; a click opens or folds it either way.
  const lastLive = (agent.status === "running" && !atPrompt) || !!s.runs?.length;
  const work = useMemo(() => turnWork(entries, lastLive), [entries, lastLive]);
  const [turnOpen, setTurnOpen] = useState<Record<number, boolean>>({});
  // Chat bubbles (S101, on unless off): your messages in the project's tint,
  // and the time as a divider only where time has passed.
  const hue = s.home ? (colorOf(s.home, prefs.projectColors) ?? hueOf(s.home.name)) : hueOf(agent.name);
  const still = useReducedMotion();
  const timeDividers = useMemo(() => dividers((bubbles ? entries.filter((e) => e.kind === "you" || e.kind === "claude") : []).map((e) => ({ key: e.n, at: e.at }))), [bubbles, entries]);
  // What each finished turn changed, shown after its last reply.
  const turnFiles = useTurnFiles(work, entries);
  const unread = plan.current?.unread ?? null;
  const folded = useMemo(() => {
    const out = new Set<number>();
    if (finding) return out;
    for (const w of work.values()) if (!(turnOpen[w.prompt] ?? workShows(w, unread))) w.work.forEach((n) => out.add(n));
    return out;
  }, [work, turnOpen, unread, finding]);
  useEffect(scroll.findActiveTurn, [t?.entries, folded]);
  // What you might send next, offered as chips under the latest reply.
  const next = useSuggestions(agent, thread, dec.latestEntry, entries, prefs);
  // A reply kept as a note, in the folder picked in Settings.
  const saveNote = async (text: string) => {
    const st = getState();
    if (!st.prefs.notesFolder) {
      flashSetting("Pick a notes folder first, in Settings › Reading & previews", { tab: "Reading & previews", row: "notes-folder" });
      return;
    }
    const project = st.projects[st.worktrees[agent.worktree_id]?.project_id ?? ""]?.name ?? "";
    const note = noteFor(text, { thread: agent.name, project, date: new Date().toLocaleDateString("sv") });
    if (isPreview()) return flash(`Saved “${note.name}” to your notes`);
    try {
      const path = await invoke<string>("save_note", { name: note.name, text: note.body });
      flash(`Saved to ${path.split("/").pop()}`);
    } catch (e) {
      flash(`Couldn't save the note: ${e}`, 6000);
    }
  };
  // What's left to ship on this thread's checkout, asked of the agent itself.
  const shipping = useRef({ agent, turnEndedAt });
  shipping.current = { agent, turnEndedAt };
  const ship = useMemo((): Ship | null => {
    const g = s.git;
    if (!g || "error" in g || !s.wt) return null;
    const kind = shipKind(g, s.wt);
    if (!kind) return null;
    const what = shipWhat(kind, g.branch ?? "this branch");
    return {
      label: SHIP_LABEL[kind],
      title: `Ask ${agent.name} to ${what}`,
      run: () => {
        const { agent: a, turnEndedAt: ended } = shipping.current;
        void enqueue(a, shipPrompt(kind, g), { turnEndedAt: ended }).then(
          (how) => flash(how === "queued" ? `Queued for ${a.name}: ${what}` : `Asked ${a.name} to ${what}`),
          () => flash(`Couldn't ask ${a.name} to ${what}`, 6000),
        );
      },
    };
  }, [s.git, s.wt, agent.name]);
  const showReply = (n: number, which = ".rd-reply") => {
    if (foldTo !== null && n < foldTo) setUnfolded(true);
    // After the fold opens, if it had to.
    requestAnimationFrame(() => {
      const el = scroller.current?.querySelector<HTMLElement>(`${which}[data-n="${n}"]`);
      if (!el) return;
      stick.current = false;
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
  const [selected, setSelected] = useState<{ entry: number; text: string; x: number; y: number } | null>(null);
  const readSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    const reply = sel?.anchorNode?.parentElement?.closest<HTMLElement>(".rd-reply[data-n]");
    const reader = scroller.current?.parentElement;
    if (!text || !reply || !sel?.rangeCount || !reader || !reply.contains(sel.focusNode)) return setSelected(null);
    const at = sel.getRangeAt(0).getBoundingClientRect();
    const frame = reader.getBoundingClientRect();
    setSelected({ entry: Number(reply.dataset.n), text, x: at.left - frame.left + at.width / 2, y: at.top - frame.top });
  };
  useEffect(() => {
    const clear = () => !window.getSelection()?.toString().trim() && setSelected(null);
    document.addEventListener("selectionchange", clear);
    return () => document.removeEventListener("selectionchange", clear);
  }, []);
  const [pointing, setPointing] = useState<number | null>(null);
  const ghost = !draft && !answerText(dec.picks, "") && !pointed && !dec.showQueued ? answerText(dec.recommended, "") : "";
  const said = answerText(dec.picks, draft);
  const outgoing = pointed && said ? (pointed.passage ? passageText(pointed.quote, said) : pointerText(pointed.quote, pointed.shot, said)) : pointed ? "" : said;
  const point = async (e: Entry) => {
    if (pointing !== null) return;
    setPointing(e.n);
    const saved = await saveMoment().catch(() => null);
    setPointing(null);
    if (saved?.noScreenshot) flash(saved.noScreenshot, 6000);
    setPointed({ entry: e.n, quote: replyQuote(e.text), shot: saved && !saved.noScreenshot ? `${saved.dir}/screenshot.png` : null });
    box.current?.focus();
  };
  // Sending, and Send & next (useSend.ts); the glide takes your message
  // from the box as it goes.
  const glideRef = useRef<ReturnType<typeof useGlide> | null>(null);
  const { outbox, landedN, nextUp, goNext, send, sendNow } = useSend({
    agent,
    entries,
    turnEndedAt,
    waiting,
    outgoing,
    d,
    dec,
    pointed,
    setPointed,
    box,
    stick,
    morphFrom: (el) => glideRef.current?.morphFrom(el),
    showReply,
  });
  const landed = landedN !== undefined;
  // Where the reply to your last message is: Seen under it, the pill's word.
  const arrival = useMemo(
    () => arrivalPhase(entries, atPrompt ? "finished" : agent.status, outbox && { after: outbox.after, at: outbox.at, delivered: outbox.sent }),
    [entries, atPrompt, agent.status, outbox],
  );
  // With chat bubbles, rows glide to their places on a spring (S109),
  // measured when what's in the column changes.
  const glide = useGlide(scroller, stick, bubbles && !still && !onPhone(), agent.id, [t?.entries, folded, foldTo, outbox, queue?.length, arrival, !!run]);
  glideRef.current = glide;
  // Behind a queued prompt, a reply still waits its turn.
  const canSend = isIdle(agent) || (atPrompt && !queue?.length);
  useReaderKeys({
    agent,
    reader: readerEl,
    scroller,
    stick,
    sheetOpen: sheets.shown !== null,
    folded: foldTo !== null,
    waiting,
    find: () => {
      setUnfolded(true);
      setFinding(true);
    },
    unfold,
    unfoldAll: () => setUnfolded(true),
    toBottom: scroll.toBottom,
    send: () => void send(!!nextUp),
    goNext,
  });
  // What the rows ask of the Read view, as one object that stays put.
  const actions = useActions({
    pick: dec.pick,
    close: () => closeThread(agent),
    toggleCheckIn: () => setCheckIn(agent.id, !checkIn.on),
    saveNote: (text: string) => void saveNote(text),
    point: (e: Entry) => void point(e),
    toggleTurn: (prompt: number, open: boolean) => setTurnOpen((was) => ({ ...was, [prompt]: open })),
    openAgent: sheets.open,
  });
  const checkInView = useMemo(() => ({ on: checkIn.on, next: checkIn.next, toggle: actions.toggleCheckIn }), [checkIn.on, checkIn.next]);
  const lastN = entries.length ? entries[entries.length - 1].n : -1;
  // Each row's props, kept to what it shows, so a row that didn't change
  // isn't drawn again (ReaderRows.tsx).
  const rowOf = (e: Entry): RowProps => {
    const base = {
      entry: e,
      agentId: agent.id,
      root: rootPath,
      fresh: fresh(e),
      bubbles,
      since: e.n === unread,
      divider: timeDividers.get(e.n) ?? null,
      files: turnFiles.get(e.n) ?? null,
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
        plan: entryPlan(e, plans),
        subsRunning,
        thisTurn: e.n > turnFrom,
        opens: agent.kind !== "codex",
      };
    return base;
  };
  const view = read.view;
  const ready = view.kind === "ready" && t;
  return (
    <Where.Provider value={where}>
      <Actions.Provider value={actions}>
        <div
          ref={readerEl}
          className={`reader${prefs.readerText ? ` is-text-${prefs.readerText}` : ""}${prefs.readerWidth === "wide" ? " is-wide" : ""}${bubbles ? " is-bubbles" : ""}`}
          style={bubbles ? ({ "--rd-hue": hue, ...arrivalMotion(still) } as CSSProperties) : undefined}
        >
          {/* Out of reach under a subagent's sheet, still in view. */}
          <div className="rd-under" inert={sheets.shown !== null}>
            {finding && (
              <ReaderFind
                scroller={scroller}
                version={t?.entries}
                start={landing}
                onClose={() => {
                  setFinding(false);
                  scroller.current?.focus();
                }}
              />
            )}
            <LinkPeek scroller={scroller} />
            {turns.length >= 3 && <TurnRail turns={turns} active={scroll.activeTurn} preview={turnPreview} onPick={(n) => showReply(n, ".rd-you")} />}
            <div
              className="rd-scroll"
              tabIndex={-1}
              ref={scroller}
              onMouseUp={readSelection}
              onKeyUp={(e) => e.shiftKey && readSelection()}
              onScroll={(e) => {
                if (selected) setSelected(null);
                scroll.onScroll(e);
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
                    {foldTo !== null && <EarlierTurns turns={plan.current!.turns} onOpen={unfold} />}
                    {entries
                      .filter((e) => (foldTo === null || e.n >= foldTo) && !folded.has(e.n))
                      .map((e) => (
                        <EntryRow key={e.n} {...rowOf(e)} />
                      ))}
                    <AutoContinueCard agent={agent.id} />
                    {outbox && !landed && (
                      <Sending glide={`sent-${outbox.at}`} text={outbox.text} sent={outbox.sent} agent={agent}>
                        <Pictures paths={picturesIn(outbox.text).map((p) => p.path)} from={agent.id} />
                      </Sending>
                    )}
                    <QueueRows
                      agent={agent}
                      queue={queue ?? []}
                      atPrompt={atPrompt}
                      onSendNow={(q) => void sendNow(q)}
                      onEdit={(q) => {
                        setDraft(draft.trim() ? `${q.text}\n\n${draft}` : q.text);
                        box.current?.focus();
                      }}
                    />
                    {next && !run && !draft && !(outbox && !landed) && !queue?.length && (
                      <NextChips
                        prompts={next}
                        onChoose={(p) => {
                          setDraft(p);
                          requestAnimationFrame(() => {
                            box.current?.focus();
                            box.current?.setSelectionRange(p.length, p.length);
                          });
                        }}
                      />
                    )}
                    {view.note && (
                      <p className="rd-note rd-read-note" role="status">
                        {view.note}
                      </p>
                    )}
                    {bubbles && waitingDots(arrival, entries) && <WaitingBubble />}
                    <Working
                      show={agent.status === "running" || !!run}
                      bubbles={bubbles}
                      pet={prefs.pet !== false}
                      arrival={arrival}
                      since={run?.at ?? agent.status_changed_at}
                      act={acting ?? (runStep && actOf(runStep))}
                      what={doing ?? run?.command ?? ""}
                      failed={failed}
                      title={run?.command}
                      text={atPrompt && !run ? "Agents are working in the background. You can keep talking." : (doing ?? (runStep ? doingLine(runStep) : null))}
                    />
                  </>
                )}
              </div>
              {selected && (
                <button
                  className="rd-about"
                  style={{ left: selected.x, top: selected.y }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setPointed({ entry: selected.entry, quote: selected.text, shot: null, passage: true });
                    setSelected(null);
                    window.getSelection()?.removeAllRanges();
                    box.current?.focus();
                  }}
                >
                  Reply about this
                </button>
              )}
              {scroll.behind && (
                <div className="rd-latest-at">
                  <button className="rd-latest" onClick={() => scroll.toBottom("smooth")}>
                    ↓ Jump to latest
                  </button>
                </div>
              )}
            </div>
            {ready && entries.length > 0 && <CatchUp hidden={waiting} agent={agent} entries={entries} queue={queue} turnEndedAt={turnEndedAt} />}
            {!waiting && docked && <DockedTodos todos={docked} />}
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
            <Composer
              agent={agent}
              root={root}
              box={box}
              d={d}
              question={question}
              leaving={leaving}
              onChoice={onPick}
              onTerminal={onTerminal}
              waiting={waiting}
              nextName={nextUp?.agent.name ?? null}
              goNext={goNext}
              pointed={pointed}
              unpoint={() => setPointed(null)}
              tappedText={answerText(dec.picks, "")}
              clearTaps={() => dec.setTapped(NO_TAPS)}
              ghost={ghost}
              takeGhost={() => dec.tap(dec.recommended)}
              outgoing={outgoing}
              canSend={canSend}
              atPrompt={atPrompt}
              messageTo={bubbles ? (s.home?.name ?? agent.name) : null}
              send={(thenNext) => void send(thenNext)}
            />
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
      </Actions.Provider>
    </Where.Provider>
  );
}
