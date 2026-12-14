// The Matrix's work in motion (S112): In motion, above Do next, is what's
// already moving: started ideas whose threads are live, and live threads
// that didn't come from an idea, what needs you first. Each row shows the
// thread's state with the app's marks; clicking its words opens the thread,
// and its four fields score it, Effort being what's left of your time.
// Landed, at the foot, holds started ideas whose thread was archived or
// whose PR merged, to mark done.
import { useEffect, useRef } from "react";
import { setDone, acceptScores, acceptThreadScores, setScore, setThreadScore } from "../nebula/ideas";
import { MOTION_LABEL, type Landed, type MotionItem, type MotionPr } from "../nebula/riceMotion";
import { FIELD_LABEL, FIELDS, QUADRANT_HINT, QUADRANT_LABEL, type Field, type Quadrant } from "../nebula/rice";
import { listedProject, setState, getState } from "../nebula/store";
import { STATUS_LABEL } from "../nebula/status";
import { ToneMark, type MarkKind } from "./Marks";
import { FieldChips, fieldsOf, REMAINING_WHY, RiceSummary, ScoreChip } from "./RiceFields";

type ProjectOf = (repo: string | null) => { name: string; hue: number | null };

/** Open a thread in Sessions, under the project it's listed as. */
export function openThread(id: string) {
  const s = getState();
  const wt = s.worktrees[s.agents[id]?.worktree_id ?? ""];
  setState({ view: "sessions", selectedSession: { Agent: id }, ...(wt ? { selectedProject: listedProject(s, wt.project_id) } : {}) });
}

/** Set one field of an in-motion row: on the idea, or the thread's own. */
export function setMotionScore(m: MotionItem, field: Field, value: number | undefined) {
  return m.idea ? setScore(m.idea.id, field, value) : setThreadScore(m.thread.id, field, value);
}

const CHECK_MARK: Record<MotionPr["checks"], MarkKind | null> = { passing: "good", failing: "bad", pending: "pending", none: null };
const CHECK_WORD: Record<MotionPr["checks"], string | null> = { passing: "checks pass", failing: "checks failing", pending: "checks running", none: null };

/** The row's mark: a question waiting, done, still running, or the PR's checks. */
function markOf(m: MotionItem): MarkKind | null {
  if (m.motion === "waiting") return "ask";
  if (m.motion === "unread") return "good";
  if (m.motion === "working") return "pending";
  if (m.motion === "review") return (m.thread.pr && CHECK_MARK[m.thread.pr.checks]) ?? "pending";
  return m.thread.status === "terminated" || m.thread.status === "disconnected" ? "bad" : null;
}

/** Where it stands, in a few words: "waiting on you", "PR #12 · checks failing". */
export function motionWords(m: MotionItem): string {
  if (m.motion === "waiting" && m.thread.held) return "at a usage limit";
  if (m.motion === "idle") return STATUS_LABEL[m.thread.status].toLowerCase();
  return MOTION_LABEL[m.motion];
}

function prWords(pr: MotionPr): string {
  return [`PR #${pr.number}${pr.state === "draft" ? " draft" : ""}`, CHECK_WORD[pr.checks]].filter(Boolean).join(" · ");
}

interface Shared {
  cursor: string | null;
  onCursor: (key: string) => void;
  keyField: Field | null;
  projectReach: Record<string, number> | undefined;
  projectOf: ProjectOf;
  /** The quadrant a scored row's value and effort fall in. */
  quadrantOf: (m: MotionItem) => Quadrant | null;
}

export function InMotion({ items, ...shared }: Shared & { items: MotionItem[] }) {
  if (!items.length) return null;
  const suggested = items.filter((m) => m.score?.suggested);
  const needs = items.filter((m) => m.motion === "waiting" || m.motion === "unread" || m.motion === "review").length;
  return (
    <section className="mx-list is-motion" aria-labelledby="mx-motion">
      <header className="mx-list-head">
        <h2 id="mx-motion">
          In motion <span className="ideas-count">{items.length}</span>
        </h2>
        <span className="mx-list-note" title={`What needs you first, then by score. ${REMAINING_WHY}.`}>
          {needs ? `${needs} need${needs === 1 ? "s" : ""} you · ` : ""}value for the effort left
        </span>
        {suggested.length > 0 && (
          <button
            className="btn btn-sm"
            onClick={() => {
              void acceptScores(suggested.filter((m) => m.idea).map((m) => m.idea!.id));
              void acceptThreadScores(suggested.filter((m) => !m.idea).map((m) => m.thread.id));
            }}
            title="Keep every suggested score here as it is"
          >
            Accept all ({suggested.length})
          </button>
        )}
      </header>
      <ul className="mx-rows">
        {items.map((m) => (
          <MotionRow key={m.key} item={m} {...shared} />
        ))}
      </ul>
    </section>
  );
}

function MotionRow({ item: m, cursor, onCursor, keyField, projectReach, projectOf, quadrantOf }: Shared & { item: MotionItem }) {
  const on = cursor === m.key;
  const li = useRef<HTMLLIElement>(null);
  const { values, soft } = fieldsOf({ project: m.project, rice: m.rice }, projectReach);
  const project = projectOf(m.project);
  const quadrant = quadrantOf(m);
  const mark = markOf(m);
  useEffect(() => {
    if (on) li.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  return (
    <li
      ref={li}
      className={`mx-row is-motion m-${m.motion}${on ? " is-cursor" : ""}${m.score?.suggested ? " is-suggested" : ""}`}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, input")) onCursor(m.key);
      }}
      aria-current={on || undefined}
    >
      <span className="mx-ring" style={project.hue === null ? undefined : ({ "--pc": project.hue } as React.CSSProperties)} aria-hidden>
        <ToneMark tone={mark} />
      </span>
      <div className="mx-row-main">
        <button className="mx-row-text" onClick={() => openThread(m.thread.id)} title={`Open the thread “${m.thread.name}” (↵)`}>
          {m.text}
        </button>
        <div className="mx-row-meta">
          <span className={`mx-motion-word is-${m.motion}`}>{motionWords(m)}</span>
          {m.thread.pr && m.thread.pr.state !== "closed" && <span className={`mx-motion-pr is-${m.thread.pr.checks}`}>{prWords(m.thread.pr)}</span>}
          <span className="mx-proj" style={project.hue === null ? undefined : ({ "--pc": project.hue } as React.CSSProperties)}>
            <span className={`mx-proj-dot${project.hue === null ? " is-unsorted" : ""}`} aria-hidden />
            {project.name}
          </span>
          {m.idea ? (
            m.thread.name !== m.idea.text && <span className="mx-motion-from" title="The thread this idea was started as">as {m.thread.name}</span>
          ) : (
            <span className="mx-motion-from" title="A thread that didn't come from an idea; its score is kept with the thread">thread</span>
          )}
          {quadrant && (
            <span className={`mx-quad-tag q-${quadrant}`} title={QUADRANT_HINT[quadrant]}>
              {QUADRANT_LABEL[quadrant]}
            </span>
          )}
          {m.score?.suggested && <span className="mx-suggested">suggested</span>}
          {!on && <RiceSummary values={values} soft={soft} />}
        </div>
        {on && (
          <div className="mx-fields">
            {FIELDS.map((f) => (
              <FieldChips
                key={f}
                field={f}
                value={values[f]}
                soft={!!soft[f]}
                softWhy={soft[f]}
                keyHint={keyField === f}
                onPick={(v) => void setMotionScore(m, f, v)}
              />
            ))}
            <span className="mx-keys" title={REMAINING_WHY}>
              {keyField ? `${FIELD_LABEL[keyField]}: press 1 to ${keyField === "reach" ? 4 : keyField === "confidence" ? 3 : 5}` : "Effort is what's left · R I C E, then a digit · ↵ opens"}
            </span>
          </div>
        )}
      </div>
      <div className="mx-row-end">
        {m.score && <ScoreChip score={m.score} quadrant={quadrant ?? undefined} big />}
        <div className="mx-row-actions">
          {m.score?.suggested && (
            <button
              className="btn btn-sm"
              onClick={() => void (m.idea ? acceptScores([m.idea.id]) : acceptThreadScores([m.thread.id]))}
              title="Keep the suggested scores as they are"
            >
              Accept
            </button>
          )}
          <button className="btn btn-sm" onClick={() => openThread(m.thread.id)} title="Open the thread (↵)">
            Open
          </button>
          {m.idea && (
            <button className="icon-btn" onClick={() => void setDone([m.idea!.id], true)} aria-label="Mark the idea done" title="Done: the idea leaves the Matrix">
              ✓
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/** Started ideas whose thread moved on, to mark done (never on their own). */
export function LandedList({ landed, projectOf }: { landed: Landed[]; projectOf: ProjectOf }) {
  if (!landed.length) return null;
  return (
    <section className="mx-list is-landed" aria-labelledby="mx-landed">
      <header className="mx-list-head">
        <h2 id="mx-landed">
          Landed <span className="ideas-count">{landed.length}</span>
        </h2>
        <span className="mx-list-note" title="Started ideas whose thread was archived or whose PR merged. They stay until you mark them done.">
          their thread archived or PR merged
        </span>
        <button className="btn btn-sm" onClick={() => void setDone(landed.map((l) => l.idea.id), true)} title="Mark every one of these ideas done">
          Mark all done
        </button>
      </header>
      <ul className="mx-rows">
        {landed.map((l) => {
          const project = projectOf(l.idea.project);
          return (
            <li key={l.idea.id} className="mx-row is-landed">
              <span className="mx-ring is-landed" aria-hidden>
                <ToneMark tone="good" />
              </span>
              <div className="mx-row-main">
                <button className="mx-row-text" onClick={() => openThread(l.thread.id)} title={`Open the thread “${l.thread.name}”`}>
                  {l.idea.text}
                </button>
                <div className="mx-row-meta">
                  <span>{l.why === "merged" ? `PR #${l.thread.pr?.number ?? ""} merged` : "thread archived"}</span>
                  <span className="mx-proj" style={project.hue === null ? undefined : ({ "--pc": project.hue } as React.CSSProperties)}>
                    <span className={`mx-proj-dot${project.hue === null ? " is-unsorted" : ""}`} aria-hidden />
                    {project.name}
                  </span>
                </div>
              </div>
              <div className="mx-row-end">
                <div className="mx-row-actions">
                  <button className="btn btn-sm" onClick={() => void setDone([l.idea.id], true)} title="The idea's done: it leaves the Matrix">
                    Mark done
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
