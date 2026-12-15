// The Matrix's small pieces (S86), shared with Ideas and the ⌘I dialog: a
// RICE field's chip picker, an idea's four fields at a glance, and its score
// chip with the breakdown on hover.
import {
  breakdown,
  FIELD_ASKS,
  FIELD_LABEL,
  FIELDS,
  QUADRANT_LABEL,
  round1,
  SCALES,
  stepOf,
  type Field,
  type Quadrant,
  reachOf,
  type Rice,
  type Score,
} from "../nebula/rice";
import type { Idea } from "../nebula/ideaList";
import "../matrix.css";

/** One field's steps as chips. The one on is the idea's; dashed while it's
 *  inherited from the project or suggested. Picking the one on keeps it as
 *  yours (inherited or suggested), or clears it (yours). */
export function FieldChips({
  field,
  value,
  soft,
  softWhy,
  onPick,
  keyHint,
}: {
  field: Field;
  value: number | undefined;
  /** Inherited or suggested: shown dashed. */
  soft?: boolean;
  softWhy?: string;
  onPick: (value: number | undefined) => void;
  /** The key that picks this field (R, I, C, E), shown when it's waiting for a digit. */
  keyHint?: boolean;
}) {
  return (
    <div className={`rice-field${keyHint ? " is-keyed" : ""}`} role="radiogroup" aria-label={FIELD_LABEL[field]}>
      <span className="rice-field-name" title={FIELD_ASKS[field]}>
        {FIELD_LABEL[field]}
      </span>
      {SCALES[field].map((s, n) => {
        const on = s.value === value;
        const tip = `${FIELD_LABEL[field]} ${s.chip}: ${s.words}. ${FIELD_ASKS[field]}${on && soft ? ` (${softWhy ?? "suggested"}; click to keep it)` : on ? " (click to clear)" : ""}`;
        return (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={`rice-chip${on ? " is-on" : ""}${on && soft ? " is-soft" : ""}`}
            title={keyHint ? `${tip} · ${n + 1}` : tip}
            onClick={() => onPick(on && !soft ? undefined : s.value)}
          >
            {s.chip}
          </button>
        );
      })}
    </div>
  );
}

/** An idea's four fields in one short line: "R 5 · I 2 · C 80% · E 30m",
 *  a dash for one not set, dashed for one inherited or suggested. */
export function RiceSummary({
  values,
  soft,
}: {
  values: Partial<Record<Field, number>>;
  soft: Partial<Record<Field, string>>;
}) {
  return (
    <span className="rice-sum">
      {FIELDS.map((f) => {
        const step = stepOf(f, values[f]);
        return (
          <span
            key={f}
            className={`rice-sum-part${step ? "" : " is-unset"}${step && soft[f] ? " is-soft" : ""}`}
            title={`${step ? `${FIELD_LABEL[f]}: ${step.words}${soft[f] ? ` (${soft[f]})` : ""}` : `${FIELD_LABEL[f]}: not set`}. ${FIELD_ASKS[f]}`}
          >
            <b>{FIELD_LABEL[f][0]}</b> {step?.chip ?? "–"}
          </span>
        );
      })}
    </span>
  );
}

/** Work in motion's Effort, said where its score is read (S112). */
export const REMAINING_WHY = "Effort here is what's left of your time on it: answering, reviewing, trying it";

/** The score, its quadrant's color, its breakdown on hover. */
export function ScoreChip({ score, quadrant, big }: { score: Score; quadrant?: Quadrant; big?: boolean }) {
  const title = `${breakdown(score)}${quadrant ? ` · ${QUADRANT_LABEL[quadrant]}` : ""}${score.suggested ? " · suggested" : ""}${score.remaining ? `. ${REMAINING_WHY}.` : ""}`;
  return (
    <span
      className={`rice-score${quadrant ? ` q-${quadrant}` : ""}${score.suggested ? " is-suggested" : ""}${big ? " is-big" : ""}`}
      title={title}
      aria-label={`Score ${round1(score.score)}: ${title}`}
    >
      {round1(score.score)}
    </span>
  );
}

/** The score worked out, one factor to a box: Reach × Impact × Confidence
 *  ÷ Effort × the deadline's push = the score, each step's words on hover.
 *  Dashed boxes aren't yours yet. */
export function Breakdown({ score, soft }: { score: Score; soft: Partial<Record<Field, string>> }) {
  const box = (key: string, label: string, chip: string, words: string, dashed?: string) => (
    <span key={key} className={`rice-factor${dashed ? " is-soft" : ""}`} title={dashed ? `${words} (${dashed})` : words}>
      <span className="rice-factor-label">{label}</span>
      <b>{chip}</b>
    </span>
  );
  const step = (f: Field, v: number) => stepOf(f, v) ?? { chip: String(v), words: "" };
  const parts = (["reach", "impact", "confidence", "effort"] as const).map((f) => {
    const s = step(f, score[f]);
    const left = f === "effort" && score.remaining;
    return box(f, left ? "Effort left" : FIELD_LABEL[f], s.chip, left ? `${s.words}. ${REMAINING_WHY}` : `${s.words}. ${FIELD_ASKS[f]}`, soft[f]);
  });
  return (
    <div className="rice-breakdown" aria-label={breakdown(score)}>
      {parts[0]}
      <i>×</i>
      {parts[1]}
      <i>×</i>
      {parts[2]}
      <i>÷</i>
      {parts[3]}
      {score.time.why && (
        <>
          <i>×</i>
          {box("time", score.time.why === "overdue" ? "Overdue" : "Due soon", String(score.time.factor), score.time.why === "overdue" ? "past its deadline" : "deadline near")}
        </>
      )}
      <i>=</i>
      <span className="rice-factor is-total" title={`Value ${round1(score.value)} (reach × impact × confidence) for ${stepOf("effort", score.effort)?.words ?? score.effort} of your time${score.remaining ? " still to give" : ""}`}>
        <span className="rice-factor-label">Score</span>
        <b>{round1(score.score)}</b>
      </span>
    </div>
  );
}

/** The four fields as a row of small selects, for the ⌘I dialog: each
 *  optional, Reach left to the project's unless picked. */
export function RiceSelects({ value, onChange }: { value: Rice; onChange: (next: Rice) => void }) {
  return (
    <div className="idea-dialog-rice" role="group" aria-label="Score (optional)" title="Score it for the Matrix (⇧⌘R), or leave it for later">
      {FIELDS.map((f) => (
        <select
          key={f}
          value={value[f] ?? ""}
          onChange={(e) => {
            const next: Rice = { ...value, [f]: e.target.value ? Number(e.target.value) : undefined };
            if (next[f] === undefined) delete next[f];
            onChange(next);
          }}
          aria-label={FIELD_LABEL[f]}
          title={FIELD_ASKS[f]}
        >
          <option value="">{f === "reach" ? "Reach: the project's" : `${FIELD_LABEL[f]}: –`}</option>
          {SCALES[f].map((s) => (
            <option key={s.value} value={s.value}>
              {FIELD_LABEL[f]}: {s.chip === s.words ? s.chip : `${s.chip}, ${s.words}`}
            </option>
          ))}
        </select>
      ))}
    </div>
  );
}

/** An idea's four values, Reach inherited when it has none, and why each
 *  is shown dashed: the project's Reach, or a suggestion. */
export function fieldsOf(idea: Pick<Idea, "project" | "rice">, projectReach: Record<string, number> | undefined) {
  const r = idea.rice;
  const reach = reachOf(idea, projectReach);
  const values: Partial<Record<Field, number>> = { reach: reach.value, impact: r?.impact, confidence: r?.confidence, effort: r?.effort };
  const soft: Partial<Record<Field, string>> = {};
  if (r?.suggested) for (const f of FIELDS) soft[f] = "suggested";
  if (reach.inherited) soft.reach = "the project's";
  return { values, soft };
}
