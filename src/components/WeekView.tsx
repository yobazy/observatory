// Metrics › Your week (S181): the week in two minutes. What moved, the few
// things the review found worth fixing, each with what it rests on and the
// number it should move, and the reviews before. You pick; it starts nothing.
import { useEffect, useState } from "react";
import { isObservatory } from "../nebula/lead";
import { flash, openSettings, setState, useAppState } from "../nebula/store";
import { againTask, daysRead, failed, fateText, fileName, fixesUnderWay, triesText, movedText, outcomeText, readText, tallyText, targetText, valueText, weekLines, weekNews, weekTask, type Week, type WeekDo, type WeekReview, type WeekSuggestion } from "../nebula/week";
import { useWeek, weekDo, readWeekAgain } from "../nebula/weekLoad";
import { keep } from "./useKept";
import "./week.css";

/** Which of Metrics' two pages shows (useKept). */
export const PAGE = "metrics.page";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Fix = (text: string, repo: string) => void;
type Act = (d: WeekDo) => Promise<boolean>;

export function WeekView({ onFix }: { onFix: Fix }) {
  const { week, error } = useWeek();
  const [busy, setBusy] = useState(false);
  const act: Act = async (d) => {
    setBusy(true);
    try {
      await weekDo(d);
      return true;
    } catch (e) {
      flash(`Couldn't do that: ${errText(e)}`);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const fresh = !!weekNews(week);
  useEffect(() => {
    // Home stops telling you of it, on every device.
    if (fresh) void weekDo({ do: "seen" }).catch(() => {});
  }, [fresh]);
  if (!week)
    return error ? (
      <p className="usage-empty" role="alert">
        Couldn&apos;t read your week: {error.replace(/\.$/, "")}.{" "}
        <button className="link-btn" onClick={readWeekAgain}>
          Try again
        </button>
      </p>
    ) : (
      <p className="usage-empty">Reading your week…</p>
    );
  const [last, ...before] = week.reviews;
  return (
    <div className="week">
      <section aria-labelledby="week-review">
        <header className="week-head">
          <h2 id="week-review">{last ? outcomeText(last) : week.settings.on ? "The first review is on its way" : "Get at most three suggestions a week"}</h2>
          {week.settings.on && (
            <button className="btn btn-sm" disabled={busy || week.running} onClick={() => void act({ do: "run" })} title="Reads the last seven days now, instead of on Monday morning">
              {week.running ? "Reading your week…" : "Review now"}
            </button>
          )}
        </header>
        {last ? (
          <p className="week-note">
            {daysRead(last)}. {readText(last)}
          </p>
        ) : (
          <p className="week-note">
            {week.settings.on ? "It runs on Monday mornings. Review now reads the last seven days." : "Your own Claude reads what was counted and the moments you marked, and says what's worth fixing. It starts nothing."}
          </p>
        )}
        {!week.settings.on && (
          <button className="btn btn-sm" onClick={() => openSettings({ row: "week-review" })}>
            {last ? "It's off. Turn it on in Settings" : "Turn it on in Settings"}
          </button>
        )}
        {last && <Suggestions r={last} week={week} act={act} onFix={onFix} busy={busy} />}
      </section>
      <Fixes week={week} act={act} onFix={onFix} busy={busy} />
      <Numbers week={week} />
      {before.length > 0 && <Before reviews={before} week={week} act={act} onFix={onFix} busy={busy} />}
    </div>
  );
}

function Numbers({ week }: { week: Week }) {
  const lines = weekLines(week.lines);
  if (!lines.length) return null;
  return (
    <section aria-labelledby="week-numbers">
      <h3 id="week-numbers">The last seven days</h3>
      <dl className="metrics-facts week-numbers">
        {lines.map((l) => (
          <div key={l.id}>
            <dt>{l.what}</dt>
            <dd>
              <b>{valueText(l.unit, l.value)}</b> <span className={l.moved === "worse" ? "is-worse" : undefined}>{movedText(l)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface Parts {
  week: Week;
  act: Act;
  onFix: Fix;
  busy: boolean;
}

/** Did they help: what was picked before, until a while after it's known. */
function Fixes({ week, ...rest }: Parts) {
  const all = fixesUnderWay(week);
  if (!all.length) return null;
  return (
    <section aria-labelledby="week-fixes">
      <h3 id="week-fixes">Fixes you picked</h3>
      <ul className="week-fixes">
        {all.map((s) => (
          <li key={s.id}>
            <b>{s.title}</b>
            <Chosen s={s} week={week} {...rest} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What became of one, and what you can still do about it. */
function Chosen({ s, week, act, onFix, busy }: Parts & { s: WeekSuggestion }) {
  const repo = useRepo(s);
  const doing = (label: string, d: WeekDo, title?: string) => (
    <button className="link-btn" disabled={busy} onClick={() => void act(d)} title={title}>
      {label}
    </button>
  );
  const applied = s.change?.applied && !s.change.reverted;
  return (
    <div className="week-acts">
      <span className="week-chose">
        {fateText(s, week)}
        {triesText(s, week).map((t, i) => (
          <small key={i}>{t}</small>
        ))}
      </span>
      {failed(s) && repo && (
        <button className="btn btn-sm" onClick={() => onFix(againTask(s, week), repo)} title="Opens New task with it filled in">
          Undo or rethink it
        </button>
      )}
      {applied && doing("Undo the change", { do: "revert", id: s.id }, "Puts the words back as they were")}
      {!s.change?.applied && !s.shipped && doing("Undo", { do: "choose", id: s.id, choice: null })}
      {s.chose === "picked" && !s.shipped && doing("It's in", { do: "shipped", id: s.id }, "It's looked at in a week or two. Its pull request merging says so by itself")}
    </div>
  );
}

/** Where its fix is worked on: a project's instructions are changed in it,
 *  the rest is Observatory's. */
function useRepo(s: WeekSuggestion): string | undefined {
  const all = Object.values(useAppState().projects);
  const at = s.change?.project;
  return (at ? all.find((p) => p.repo_path === at) : all.find(isObservatory))?.repo_path;
}

function Suggestions({ r, ...rest }: Parts & { r: WeekReview }) {
  if (!r.suggestions.length) return null;
  return (
    <ol className="week-list">
      {r.suggestions.map((s) => (
        <Suggestion key={s.id} s={s} {...rest} />
      ))}
    </ol>
  );
}

function Suggestion({ s, week, act, onFix, busy }: Parts & { s: WeekSuggestion }) {
  const repo = useRepo(s);
  const yours = !!s.change && !s.change.project;
  const start = async () => {
    if (await act({ do: "choose", id: s.id, choice: "picked" })) if (repo) onFix(weekTask(s, week), repo);
  };
  return (
    <li className={`week-item${s.chose === "rejected" ? " is-rejected" : ""}`}>
      <h3>{s.title}</h3>
      <p>{s.why}</p>
      <dl className="week-aims">
        <div>
          <dt>Should move</dt>
          <dd>{targetText(s, week)}</dd>
        </div>
        <div>
          <dt>What you&apos;d gain</dt>
          <dd>{s.gain}</dd>
        </div>
      </dl>
      <details className="week-why">
        <summary>What it rests on</summary>
        <ul>
          {s.evidence.map((e) => (
            <li key={e.id}>
              {e.kind === "message" && "You wrote, "}
              {e.kind === "moment" && "You marked, "}
              {e.text}
            </li>
          ))}
        </ul>
      </details>
      {s.change && (
        <figure className="week-diff">
          <figcaption>
            {s.change.old ? "Changes" : "Adds to the end of"} {fileName(s.change.file)}
          </figcaption>
          <pre>
            {s.change.old && s.change.old.split("\n").map((l, i) => <del key={`o${i}`}>- {l}</del>)}
            {s.change.new.split("\n").map((l, i) => (
              <ins key={`n${i}`}>+ {l}</ins>
            ))}
          </pre>
        </figure>
      )}
      {s.chose ? (
        <Chosen s={s} week={week} act={act} onFix={onFix} busy={busy} />
      ) : (
        <div className="week-acts">
          {yours ? (
            <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => void act({ do: "apply", id: s.id })} title="Changes the file on the machine that keeps your metrics">
              Approve this change
            </button>
          ) : (
            <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => void start()} title={repo ? "Opens New task with it filled in" : "Its project isn't in your list, so it's only noted as picked"}>
              {repo ? "Start this fix" : "Pick it"}
            </button>
          )}
          <button className="btn btn-sm" disabled={busy} onClick={() => void act({ do: "choose", id: s.id, choice: "rejected" })} title="It isn't suggested again">
            Not this one
          </button>
        </div>
      )}
    </li>
  );
}

function Before({ reviews, ...rest }: Parts & { reviews: WeekReview[] }) {
  return (
    <section aria-labelledby="week-before">
      <h3 id="week-before">Earlier weeks</h3>
      {reviews.map((r) => (
        <details key={r.at} className="week-old">
          <summary>
            <span>{daysRead(r)}</span> {[outcomeText(r), tallyText(r)].filter(Boolean).join(": ")}
          </summary>
          <Suggestions r={r} {...rest} />
        </details>
      ))}
    </section>
  );
}

/** Metrics, on Your week. */
export function openWeek() {
  keep(PAGE, "week");
  setState({ view: "metrics" });
}

/** Home's line: a review you haven't seen. */
export function WeekNote() {
  const { week } = useWeek();
  const news = weekNews(week);
  if (!news) return null;
  return (
    <button type="button" className="week-home" onClick={openWeek}>
      <strong>{news.title}</strong>
      <span>{news.line}</span>
    </button>
  );
}
