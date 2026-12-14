// A subagent's own thread, in a sheet over the Read view.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { doingLine, liveStep, merge, type Entry, type Transcript } from "../../nebula/transcript";
import { entryPlan, replayPlans } from "../../nebula/readerTodos";
import { stateLine, subagentOf, type Subagent } from "../../nebula/subagents";
import { SubagentFacts, SubagentMark } from "./SubagentRow";
import { EntryRow } from "./ReaderRows";
import { StepSource } from "./StepOutput";

/** `sub` as its row in `entries` says it is now, or as it was when it was
 *  opened if they don't have it. `live` says where the thread is at an entry. */
function follow(sub: Subagent, entries: Entry[], live: (e: Entry) => { running: boolean; thisTurn: boolean }): Subagent {
  for (const e of entries) for (const s of e.steps) if (s.id === sub.call) return subagentOf(s, live(e)) ?? sub;
  return sub;
}

/** The subagent sheets open over a thread, kept with the thread they were
 *  opened in: another thread starts with none. A sheet follows its row as
 *  things move on: one opened from the thread, the thread's row; one opened
 *  from a subagent's sheet, the row in that subagent's thread, read again
 *  here while it shows. */
export function useSheets(thread: string, session: string, entries: Entry[], subsRunning: boolean, turnFrom: number) {
  const [open, setOpen] = useState<{ thread: string; subs: Subagent[] }>({ thread, subs: [] });
  const sheets = open.thread === thread ? open.subs : [];
  const setSheets = (change: (was: Subagent[]) => Subagent[]) => setOpen((o) => ({ thread, subs: change(o.thread === thread ? o.subs : []) }));
  const opener = useRef<HTMLElement | null>(null);
  const first = useMemo(
    () => (sheets[0] ? follow(sheets[0], entries, (e) => ({ running: subsRunning, thisTurn: e.n > turnFrom })) : null),
    [sheets, entries, subsRunning, turnFrom],
  );
  const parent = sheets.length === 2 ? first : sheets.length > 2 ? sheets[sheets.length - 2] : null;
  const parentThread = useSubagentTranscript(session, parent);
  const shown =
    sheets.length <= 1
      ? first
      : follow(sheets[sheets.length - 1], parentThread?.entries ?? [], () => ({ running: subsRunning && parent?.state === "running", thisTurn: true }));
  return {
    count: sheets.length,
    shown,
    parent,
    open: (sub: Subagent) => {
      if (!sheets.length) opener.current = document.activeElement as HTMLElement | null;
      setSheets((was) => [...was, sub]);
    },
    back: () => setSheets((was) => was.slice(0, -1)),
    close: () => {
      setSheets(() => []);
      // Back to the row it was opened from.
      requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
    },
  };
}

/** What a subagent did, read as it grows: from transcript.rs, or made up in
 *  the browser preview. Read again while it runs; nothing for no subagent. */
function useSubagentTranscript(session: string, sub: Subagent | null): Transcript | null | undefined {
  // What was read, and for which call: another call shows nothing until read.
  const [got, setGot] = useState<{ call: string; t: Transcript | null } | null>(null);
  const call = sub?.call ?? "";
  const running = sub?.state === "running";
  useEffect(() => {
    if (!call) return;
    let live = true;
    const read = async () => {
      let t: Transcript | null = null;
      try {
        t = isPreview()
          ? await (await import("../../nebula/mockThread")).mockSubagent(call)
          : await invoke<Transcript | null>("subagent_transcript", { session, call, agent: sub?.agentId ?? null, from: null });
      } catch {
        // No log to read: the sheet says so.
      }
      if (!live) return;
      // Nothing new: keep what's shown as it is (merge hands back the same entries).
      setGot((prev) => {
        if (prev?.call !== call || !prev.t || !t || !t.entries.length) return { call, t };
        const entries = merge(prev.t.entries, t.entries, t.dropped);
        return entries === prev.t.entries && t.dropped === prev.t.dropped ? prev : { call, t: { ...t, entries } };
      });
    };
    void read();
    const timer = running ? window.setInterval(read, 2500) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [session, call, sub?.agentId, running]);
  return call && got?.call === call ? got.t : undefined;
}

const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab wrap inside the sheet.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/native-chat-subagent-sheet-tab.ts */
function trapTab(e: React.KeyboardEvent, sheet: HTMLElement) {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
  const items = [...sheet.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => el.offsetParent !== null);
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const to = !first ? sheet : e.shiftKey ? (active === first || active === sheet ? last : null) : active === last ? first : null;
  if (to) {
    e.preventDefault();
    to.focus();
  }
}

/** A subagent's own thread in a sheet over most of the Read pane: what it
 *  was asked, then its steps and replies, set as the thread's are. Esc or a
 *  click outside closes it; Back goes to the subagent that sent this one.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheet.tsx,
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheetHeader.tsx */
export function SubagentSheet({
  sub,
  session,
  root,
  running,
  back,
  onBack,
  onClose,
}: {
  sub: Subagent;
  session: string;
  root: string;
  /** Whether the thread it's from still runs. */
  running: boolean;
  /** The subagent that sent this one, to go back to. */
  back: Subagent | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useSubagentTranscript(session, sub);
  // Focus starts on what scrolls, so the arrow keys and Space read on.
  const body = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => t?.entries ?? [], [t]);
  const plans = useMemo(() => replayPlans(entries), [entries]);
  const last = entries[entries.length - 1];
  // Its own subagents are going while it is.
  const subsRunning = running && sub.state === "running";
  // Its steps' output is in its own log, found by the call that sent it.
  const source = useMemo(() => ({ session, call: sub.call, agent: sub.agentId }), [session, sub.call, sub.agentId]);
  useLayoutEffect(() => {
    body.current?.focus({ preventScroll: true });
  }, [sub.call]);
  return (
    <>
      <div className="rd-sheet-scrim" aria-hidden onClick={onClose} />
      <div
        className="rd-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-sheet-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          trapTab(e, e.currentTarget);
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (back) onBack();
            else onClose();
          }
        }}
      >
        <div className="rd-sheet-head">
          {back && (
            <button type="button" className="link-btn rd-sheet-back" onClick={onBack} title={`Back to ${back.about}`}>
              ‹ Back
            </button>
          )}
          <SubagentMark state={sub.state} />
          <h3 id="rd-sheet-title" className="rd-sheet-title" title={sub.about}>
            {sub.about}
          </h3>
          {sub.kind && <span className="rd-sheet-kind">{sub.kind}</span>}
          <span className="rd-sheet-state" aria-live="polite">
            {stateLine(sub)}
            <SubagentFacts sub={sub} kind={false} />
          </span>
          <button type="button" className="rd-sheet-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            ×
          </button>
        </div>
        <div className="rd-sheet-body" ref={body} tabIndex={-1}>
          <StepSource.Provider value={session && sub.call ? source : null}>
            <div className="rd-col">
              {t === undefined ? (
                <p className="rd-note">Reading what it did…</p>
              ) : !entries.length ? (
                <p className="rd-note">{sub.state === "running" ? "Nothing from it yet." : "Its log isn't on this Mac."}</p>
              ) : (
                entries.map((e, i) => (
                  <EntryRow
                    key={e.n}
                    entry={e}
                    agentId=""
                    root={root}
                    fresh={false}
                    bubbles={false}
                    plain
                    first={i === 0}
                    stepsLive={sub.state === "running" && e === last}
                    plan={entryPlan(e, plans)}
                    subsRunning={subsRunning}
                    thisTurn
                    opens
                  />
                ))
              )}
              {sub.state === "running" && entries.length > 0 && (
                <p className="rd-note rd-working">
                  <span className="rd-pulse" aria-hidden />
                  <span className="rd-doing">{last && liveStep(entries, false) ? doingLine(liveStep(entries, false)!) : "Working…"}</span>
                </p>
              )}
            </div>
          </StepSource.Provider>
        </div>
      </div>
    </>
  );
}
