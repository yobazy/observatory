// The Matrix's lists (S86): Do next, the scored open ideas by score, and
// under it the unscored ones with Suggest scores; In motion goes above and
// Landed below (MatrixMotion.tsx, S112). The row with the cursor
// (↑/↓, or a dot clicked) opens to its four fields as chip pickers; the
// others show them in one short line.
import { setState } from "../nebula/store";
import { useEffect, useRef, type ReactNode } from "react";
import { due, dueLabel, type Idea } from "../nebula/ideaList";
import { acceptScores, setScore } from "../nebula/ideas";
import { FIELD_LABEL, FIELDS, QUADRANT_HINT, QUADRANT_LABEL, type Field, type Quadrant, type Score } from "../nebula/rice";
import { suggestScores, useSuggesting } from "../nebula/riceRunner";
import { FieldChips, fieldsOf, RiceSummary, ScoreChip } from "./RiceFields";
import { Empty } from "./Marks";

export interface Row {
  idea: Idea;
  score: Score | null;
  quadrant: Quadrant | null;
  /** Its place in Do next, from 1; none while unscored. */
  rank: number | null;
}

interface Shared {
  cursor: string | null;
  onCursor: (id: string) => void;
  ticked: Set<string>;
  onTick: (id: string) => void;
  /** The field R, I, C or E picked, waiting for a digit. */
  keyField: Field | null;
  projectReach: Record<string, number> | undefined;
  today: string;
  /** A project's name and hue (null: Unsorted, no color). */
  projectOf: (repo: string | null) => { name: string; hue: number | null };
  onStart: (idea: Idea) => void;
  onDone: (ids: string[]) => void;
  /** "3 already moving on plantwise", when its project has that many in motion (S112). */
  wipOf: (repo: string | null) => string | null;
}

export function DoNext({
  rows,
  unscored,
  focus,
  before,
  after,
  ...shared
}: Shared & { rows: Row[]; unscored: Row[]; focus: string | undefined; before?: ReactNode; after?: ReactNode }) {
  const suggesting = useSuggesting();
  // How much is moving on a project already: on its first idea, not all of them.
  const firsts = new Set([...rows, ...unscored].filter((r, n, all) => all.findIndex((o) => o.idea.project === r.idea.project) === n));
  const suggested = rows.filter((r) => r.score?.suggested).map((r) => r.idea.id);
  return (
    <div className="mx-lists">
      {before}
      <section className="mx-list" aria-labelledby="mx-next">
        <header className="mx-list-head">
          <h2 id="mx-next">Do next</h2>
          {rows.length > 0 && (
            <span className="mx-list-note" title="By score: value for your time, sooner when a deadline is near">
              by score
            </span>
          )}
          {suggested.length > 0 && (
            <button className="btn btn-sm" onClick={() => void acceptScores(suggested)} title="Keep every suggested score as it is">
              Accept all ({suggested.length})
            </button>
          )}
        </header>
        {rows.length ? (
          <ol className="mx-rows">
            {rows.map((r) => (
              <MatrixRow key={r.idea.id} row={r} first={firsts.has(r)} {...shared} />
            ))}
          </ol>
        ) : (
          <Empty
            icon="matrix"
            line={unscored.length ? "Nothing scored yet. Give a row below an impact, confidence and effort to rank it." : "No open ideas. Ideas you write show here, ranked by value for your time."}
            title={unscored.length ? "Or Suggest scores, and keep the ones that look right." : undefined}
            action={unscored.length ? undefined : { label: "Open Ideas", keys: "⇧⌘I", run: () => setState({ view: "ideas" }) }}
          />
        )}
      </section>
      {unscored.length > 0 && (
        <section className="mx-list is-unscored" aria-labelledby="mx-unscored">
          <header className="mx-list-head">
            <h2 id="mx-unscored">
              Unscored <span className="ideas-count">{unscored.length}</span>
            </h2>
            <span className="mx-list-note" title="Not on the matrix until they have impact, confidence and effort">
              need impact, confidence, effort
            </span>
            <button
              className="btn btn-sm btn-primary"
              disabled={suggesting}
              onClick={() => void suggestScores(focus)}
              title="Ask the agent CLI (Settings › Thread tagging, else Claude Haiku) to score these from their words and their project's card. Its scores show dashed until you accept them."
            >
              {suggesting ? "Suggesting…" : "Suggest scores"}
            </button>
          </header>
          <ul className="mx-rows">
            {unscored.map((r) => (
              <MatrixRow key={r.idea.id} row={r} first={firsts.has(r)} {...shared} />
            ))}
          </ul>
        </section>
      )}
      {after}
    </div>
  );
}

function MatrixRow({ row, cursor, onCursor, ticked, onTick, keyField, projectReach, today, projectOf, onStart, onDone, wipOf, first }: Shared & { row: Row; /** Its project's first here. */ first: boolean }) {
  const { idea, score, quadrant, rank } = row;
  const on = cursor === idea.id;
  const li = useRef<HTMLLIElement>(null);
  const { values, soft } = fieldsOf(idea, projectReach);
  const project = projectOf(idea.project);
  const when = due(idea, today);
  const wip = first || on ? wipOf(idea.project) : null;
  useEffect(() => {
    if (on) li.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  return (
    <li
      ref={li}
      className={`mx-row${on ? " is-cursor" : ""}${score?.suggested ? " is-suggested" : ""}`}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, input")) onCursor(idea.id);
      }}
      aria-current={on || undefined}
    >
      <input type="checkbox" checked={ticked.has(idea.id)} onChange={() => onTick(idea.id)} aria-label={`Tick “${idea.text}”`} title="Tick it, to send several to Dispatch" />
      {rank !== null ? (
        <span className="mx-rank" aria-label={`Number ${rank}`}>
          {rank}
        </span>
      ) : (
        <span className="mx-rank is-none" aria-hidden />
      )}
      <div className="mx-row-main">
        <button className="mx-row-text" onClick={() => onCursor(idea.id)} title={idea.text}>
          {idea.text}
        </button>
        <div className="mx-row-meta">
          <span className="mx-proj" style={project.hue === null ? undefined : ({ "--pc": project.hue } as React.CSSProperties)}>
            <span className={`mx-proj-dot${project.hue === null ? " is-unsorted" : ""}`} aria-hidden />
            {project.name}
          </span>
          {quadrant && (
            <span className={`mx-quad-tag q-${quadrant}`} title={QUADRANT_HINT[quadrant]}>
              {QUADRANT_LABEL[quadrant]}
            </span>
          )}
          {idea.deadline && <span className={`mx-due${when ? ` is-${when}` : ""}`}>{dueLabel(idea.deadline, today)}</span>}
          {score?.suggested && <span className="mx-suggested">suggested</span>}
          {wip && (
            <span className="mx-wip" title="Threads in motion on this project already: finishing one may be worth more than starting this">
              {wip}
            </span>
          )}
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
                onPick={(v) => void setScore(idea.id, f, v)}
              />
            ))}
            <span className="mx-keys">
              {keyField ? `${FIELD_LABEL[keyField]}: press 1 to ${keyField === "reach" ? 4 : keyField === "confidence" ? 3 : 5}` : "R I C E, then a digit · ↵ starts"}
            </span>
          </div>
        )}
      </div>
      <div className="mx-row-end">
        {score && quadrant && <ScoreChip score={score} quadrant={quadrant} big />}
        <div className="mx-row-actions">
          {score?.suggested && (
            <button className="btn btn-sm" onClick={() => void acceptScores([idea.id])} title="Keep the suggested scores as they are">
              Accept
            </button>
          )}
          <button className="btn btn-sm" onClick={() => onStart(idea)} title="Start it as a task: the new-task box opens with it written in (↵)">
            Start
          </button>
          <button className="icon-btn" onClick={() => onDone([idea.id])} aria-label="Mark done" title="Done, without starting it">
            ✓
          </button>
        </div>
      </div>
    </li>
  );
}
