// What steps changed: a step's diff, and a finished turn's changed files,
// rolled up.
import { Component, lazy, memo, Suspense, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { gutterChars, parseStepDiff, patchText, type ChangeKind, type StepDiff } from "../../nebula/readerDiff";
import { FILE_LIMIT, changedFiles, fileType, relativeTo, type ChangedFile } from "../../nebula/readerFiles";
import type { TurnWork } from "../../nebula/readerTurns";
import { isSubagentStep } from "../../nebula/subagents";
import type { Entry, TStep } from "../../nebula/transcript";
import { openFileAt } from "../../nebula/preview";
import { copy, Where } from "./Md";
import { useDiffReady, warmDiff } from "./diffWarm";
import { readSubagent } from "./readSubagent";
import "./diffs.css";

/** A subagent's thread, read once it's done, by session and call: its edits
 *  count in its parent's turn. */
const subsRead = new Map<string, Entry[]>();
const subsAsked = new Set<string>();
// How many have come in, for whichever Read view is showing when one does.
let subsCount = 0;
const subsHeard = new Set<() => void>();
const hearSubs = (l: () => void) => {
  subsHeard.add(l);
  return () => subsHeard.delete(l);
};

/** Whether a subagent's call is done with, so what it changed won't grow. */
const settled = (s: TStep) => s.ok !== null && !(s.agent?.background && !s.agent.ended);

/** The threads of the subagents finished turns sent off, by call, read as
 *  they're asked for (one at a time). */
function useSubagentEdits(session: string, calls: TStep[]): Map<string, Entry[]> {
  const read = useSyncExternalStore(hearSubs, () => subsCount);
  const want = calls.filter((s) => s.id && !subsRead.has(`${session}:${s.id}`) && !subsAsked.has(`${session}:${s.id}`));
  const key = want.map((s) => s.id).join(" ");
  useEffect(() => {
    if (!key) return;
    // Asked once each.
    for (const s of want) subsAsked.add(`${session}:${s.id}`);
    void (async () => {
      for (const s of want) {
        const t = await readSubagent(session, s.id!, s.agent?.id ?? null);
        subsRead.set(`${session}:${s.id}`, t?.entries ?? []);
        subsCount++;
        subsHeard.forEach((l) => l());
      }
    })();
    // `want` is what `key` names.
  }, [session, key]);
  return useMemo(() => {
    const out = new Map<string, Entry[]>();
    for (const s of calls) {
      const got = subsRead.get(`${session}:${s.id}`);
      if (got?.length) out.set(s.id!, got);
    }
    return out;
    // `read` says another came in.
  }, [calls, session, read]);
}

/** What a finished turn changed, worked out again only when its entries or
 *  the subagent threads it counts changed: kept by its last reply. */
const filesKept = new WeakMap<Entry, { from: Entry[]; subs: number; files: ChangedFile[] }>();
function filesOf(reply: Entry, work: Entry[], root: string, subs: Map<string, Entry[]>): ChangedFile[] {
  const counted = work.reduce((n, e) => n + e.steps.filter((s) => s.id && subs.has(s.id)).length, 0);
  const had = filesKept.get(reply);
  if (had && had.subs === counted && had.from.length === work.length && had.from.every((e, i) => e === work[i])) return had.files;
  const files = changedFiles(work, root, subs);
  filesKept.set(reply, { from: work, subs: counted, files });
  return files;
}

/** What each finished turn changed, by its last reply, to show after it:
 *  its subagents' edits counted in, and each file one row however its
 *  path was written. */
export function useTurnFiles(work: Map<number, TurnWork>, entries: Entry[], root: string, session: string): Map<number, ChangedFile[]> {
  const byN = useMemo(() => new Map(entries.map((e) => [e.n, e])), [entries]);
  const calls = useMemo(() => {
    const out: TStep[] = [];
    for (const w of work.values())
      if (w.ended) for (const n of w.work) for (const s of byN.get(n)?.steps ?? []) if (isSubagentStep(s) && s.id && settled(s)) out.push(s);
    return out;
  }, [work, byN]);
  const subs = useSubagentEdits(session, calls);
  return useMemo(() => {
    const out = new Map<number, ChangedFile[]>();
    for (const w of work.values()) {
      const reply = byN.get(w.reply);
      if (!w.ended || !reply) continue;
      const files = filesOf(reply, w.work.map((n) => byN.get(n)!).filter(Boolean), root, subs);
      if (files.length) out.set(w.reply, files);
    }
    return out;
  }, [work, byN, root, subs]);
}

/** What an edit changed, when you ask: its grammar starts loading as the
 *  pointer or focus reaches the button, so it opens coloured. (What a step
 *  printed is StepOutput.) */
export function StepDetail({ detail, path, shown = false }: { detail: string; path: string; shown?: boolean }) {
  // Verbose (readDetail.ts) opens it; changing that opens or folds it again.
  const [open, setOpen] = useState(shown);
  const [level, setLevel] = useState(shown);
  if (level !== shown) {
    setLevel(shown);
    setOpen(shown);
  }
  const diff = useMemo(() => (open ? parseStepDiff(detail) : null), [detail, open]);
  const warm = () => warmDiff(path);
  return (
    <>
      <button className="link-btn rd-step-more" onClick={() => setOpen(!open)} onPointerEnter={warm} onFocus={warm} aria-expanded={open}>
        {open ? "Hide" : "Diff"}
      </button>
      {diff && <DiffCard diff={diff} path={path} />}
    </>
  );
}

/** "+12 −3", as a change's size. */
export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="rd-counts" aria-label={`${added} added, ${removed} removed`}>
      <span className="is-add">+{added}</span> <span className="is-del">−{removed}</span>
    </span>
  );
}

const KIND_SAID: Record<ChangeKind, string> = { added: "New file", deleted: "Deleted", renamed: "Moved", edited: "Edited" };

/** What happened to a file, as a page with a mark: a plus for a new one, a
 *  minus for a deleted one, an arrow for a moved one, a pen for an edit. */
export function ChangeIcon({ kind }: { kind: ChangeKind }) {
  return (
    <svg className={`rd-change-icon is-${kind}`} width="13" height="13" viewBox="0 0 16 16" role="img" aria-label={KIND_SAID[kind]}>
      <path d="M4 1.75h5.25L12.5 5v9.25H4z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      {kind === "added" && <path d="M8.25 7.25v4.5M6 9.5h4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
      {kind === "deleted" && <path d="M6 9.5h4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
      {kind === "renamed" && <path d="M6 9.5h4.25M8.5 7.75l1.75 1.75-1.75 1.75" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />}
      {kind === "edited" && <path d="M6.25 11.5l.4-1.6 3.1-3.1 1.2 1.2-3.1 3.1z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />}
    </svg>
  );
}

/** A moved file's old name, struck through, before its new one. */
export function MovedFrom({ from, shown }: { from: string; shown: string }) {
  return (
    <>
      <s className="rd-moved-from" title={from} aria-hidden>
        {shown}
      </s>
      <span className="sr-only">Moved from {from} to</span>
      <span className="rd-moved-arrow" aria-hidden>
        →
      </span>
    </>
  );
}

/** A change's lines as plain rows: before the colours load, and when they
 *  can't. Numbered where the log says where they landed. */
function PlainRows({ diff }: { diff: StepDiff }) {
  const gutter = gutterChars(diff);
  return (
    // Focusable, so it scrolls from the keyboard too.
    <div className="rd-dbody" tabIndex={0}>
      {diff.rows.map((r, i) =>
        r.kind === "gap" ? (
          <div key={i} className="rd-drow is-gap" role="separator" aria-label="Lines not shown">
            ⋯
          </div>
        ) : (
          <div key={i} className={`rd-drow is-${r.kind}`}>
            {gutter > 0 && (
              <span className="rd-dnum" style={{ width: `${gutter}ch` }} aria-hidden>
                {r.line ?? ""}
              </span>
            )}
            <span className="rd-dsign" aria-hidden>
              {r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}
            </span>
            <span className="rd-dtext">{r.text}</span>
          </div>
        ),
      )}
    </div>
  );
}

const DiffBody = lazy(() => import("./DiffBody"));

/** Plain rows instead of a coloured body that threw. */
class Fallback extends Component<{ plain: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.plain : this.props.children;
  }
}

/** A change's lines in a box that scrolls past 18rem, coloured by its
 *  language with the words that changed marked, and Copy diff on hover.
 *  Plain rows until the colours have loaded, and if they can't.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCard.tsx */
function DiffCard({ diff, path }: { diff: StepDiff; path: string }) {
  const ready = useDiffReady(path);
  const plain = <PlainRows diff={diff} />;
  if (!diff.rows.length) return null;
  return (
    <div className="rd-dcard">
      <button className="rd-copy rd-dcopy" onClick={() => copy(patchText(diff), "the diff")} title="Copy this change as a patch">
        Copy diff
      </button>
      {ready ? (
        <Fallback key={path} plain={plain}>
          <Suspense fallback={plain}>
            <DiffBody diff={diff} path={path} />
          </Suspense>
        </Fallback>
      ) : (
        plain
      )}
    </div>
  );
}

/** One changed file: what happened to it, its name and folder in the
 *  thread's checkout, its size and kind, opening to every change to it,
 *  and Open beside it unless it's gone. */
function FileRow({ f, root, isOpen, onToggle }: { f: ChangedFile; root: string; isOpen: boolean; onToggle: () => void }) {
  const where = useContext(Where);
  const rel = relativeTo(f.path, root);
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  const from = f.from ? relativeTo(f.from, root) : null;
  const warm = () => warmDiff(f.path);
  const canOpen = f.kind !== "deleted" && f.path.startsWith("/");
  return (
    <div className="rd-file">
      <div className="rd-file-line">
        <button
          className={`rd-file-row${isOpen ? " is-open" : ""}`}
          aria-expanded={f.steps.length ? isOpen : undefined}
          disabled={!f.steps.length}
          title={f.path}
          onClick={onToggle}
          // Its changes open with the row: load their grammar on the way.
          onPointerEnter={warm}
          onFocus={warm}
        >
          <ChangeIcon kind={f.kind} />
          {from && <MovedFrom from={f.from!} shown={from.slice(from.lastIndexOf("/") + 1)} />}
          <span className="rd-file-name">{name}</span>
          <span className="rd-file-dir">{rel.slice(0, -name.length)}</span>
          {f.added + f.removed > 0 && <Counts added={f.added} removed={f.removed} />}
          <span className="rd-file-kind">{f.kind === "deleted" ? "Deleted" : fileType(f.path)}</span>
          {f.truncated && <span className="rd-file-cut">Diff truncated</span>}
        </button>
        {canOpen && (
          <button className="link-btn rd-file-open" title={`Open ${rel} (⌘-click: in its app)`} onClick={(e) => openFileAt(e, f.path, undefined, where.from || null)}>
            Open
          </button>
        )}
      </div>
      {isOpen && f.steps.map((s, i) => <DiffCard key={i} diff={parseStepDiff(s.detail!)} path={f.path} />)}
    </div>
  );
}

/** What a finished turn changed, file by file: "3 changed files", each
 *  opening to its changes, the first few listed and "Show N more" for
 *  the rest.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/diffs/NativeChatTurnDiffRollup.tsx */
export const TurnFiles = memo(function TurnFiles({ files, root }: { files: ChangedFile[]; root: string }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const shown = all ? files : files.slice(0, FILE_LIMIT);
  const added = files.reduce((k, f) => k + f.added, 0);
  const removed = files.reduce((k, f) => k + f.removed, 0);
  return (
    <section className="rd-files" aria-label="Changed files">
      <p className="rd-files-head">
        <span>{files.length === 1 ? "1 changed file" : `${files.length} changed files`}</span>
        <Counts added={added} removed={removed} />
        {files.some((f) => f.truncated) && <span>Partial diff</span>}
      </p>
      {shown.map((f) => (
        <FileRow
          key={f.path}
          f={f}
          root={root}
          isOpen={open.has(f.path)}
          onToggle={() =>
            setOpen((was) => {
              const next = new Set(was);
              if (!next.delete(f.path)) next.add(f.path);
              return next;
            })
          }
        />
      ))}
      {files.length > shown.length && (
        <button className="link-btn rd-files-more" onClick={() => setAll(true)}>
          Show {files.length - shown.length} more
        </button>
      )}
    </section>
  );
});
