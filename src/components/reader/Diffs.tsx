// What steps changed: a step's diff or failed output, and a finished turn's
// changed files, rolled up.
import { memo, useMemo, useState } from "react";
import { FILE_LIMIT, changedFiles, gutterChars, parseStepDiff, patchText, type ChangedFile, type StepDiff } from "../../nebula/readerDiff";
import type { TurnWork } from "../../nebula/readerTurns";
import type { Entry } from "../../nebula/transcript";
import { copy } from "./Md";

/** What a finished turn changed, worked out again only when its entries
 *  changed: kept by its last reply. */
const filesKept = new WeakMap<Entry, { from: Entry[]; files: ChangedFile[] }>();
function filesOf(reply: Entry, work: Entry[]): ChangedFile[] {
  const had = filesKept.get(reply);
  if (had && had.from.length === work.length && had.from.every((e, i) => e === work[i])) return had.files;
  const files = changedFiles(work);
  filesKept.set(reply, { from: work, files });
  return files;
}

/** What each finished turn changed, by its last reply, to show after it. */
export function useTurnFiles(work: Map<number, TurnWork>, entries: Entry[]): Map<number, ChangedFile[]> {
  return useMemo(() => {
    const out = new Map<number, ChangedFile[]>();
    const byN = new Map(entries.map((e) => [e.n, e]));
    for (const w of work.values()) {
      const reply = byN.get(w.reply);
      if (!w.ended || !reply) continue;
      const files = filesOf(reply, w.work.map((n) => byN.get(n)!).filter(Boolean));
      if (files.length) out.set(w.reply, files);
    }
    return out;
  }, [work, entries]);
}

/** What a step changed, or how it failed: a failure shows at once, a
 *  change when you ask. */
export function StepDetail({ detail, failed, output }: { detail: string; failed: boolean; output: boolean }) {
  const [open, setOpen] = useState(failed);
  const diff = useMemo(() => (output ? null : parseStepDiff(detail)), [detail, output]);
  return (
    <>
      <button className="link-btn rd-step-more" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide" : output ? "Output" : "Diff"}
      </button>
      {open && (diff ? <DiffCard diff={diff} /> : <pre className="rd-diff is-output">{detail}</pre>)}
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

/** A change's lines, numbered where the log says where they landed, in a
 *  box that scrolls past 18rem; Copy diff on hover.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCard.tsx */
function DiffCard({ diff }: { diff: StepDiff }) {
  const gutter = gutterChars(diff);
  return (
    <div className="rd-dcard">
      <button className="rd-copy rd-dcopy" onClick={() => copy(patchText(diff), "the diff")} title="Copy this change as a patch">
        Copy diff
      </button>
      {/* Focusable, so it scrolls from the keyboard too. */}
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
      {shown.map((f) => {
        const rel = root && f.path.startsWith(`${root}/`) ? f.path.slice(root.length + 1) : f.path;
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        const isOpen = open.has(f.path);
        return (
          <div key={f.path} className="rd-file">
            <button
              className={`rd-file-row${isOpen ? " is-open" : ""}`}
              aria-expanded={isOpen}
              title={f.path}
              onClick={() =>
                setOpen((was) => {
                  const next = new Set(was);
                  if (!next.delete(f.path)) next.add(f.path);
                  return next;
                })
              }
            >
              <span className="rd-file-name">{name}</span>
              <span className="rd-file-dir">{rel.slice(0, -name.length)}</span>
              <Counts added={f.added} removed={f.removed} />
              {f.truncated && <span className="rd-file-cut">Diff truncated</span>}
            </button>
            {isOpen && f.steps.map((s, i) => (s.detail ? <DiffCard key={i} diff={parseStepDiff(s.detail)} /> : null))}
          </div>
        );
      })}
      {files.length > shown.length && (
        <button className="link-btn rd-files-more" onClick={() => setAll(true)}>
          Show {files.length - shown.length} more
        </button>
      )}
    </section>
  );
});
