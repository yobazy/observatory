// Metrics › Over time (S207): are you getting more done? Merged pull requests
// a week, from GitHub, whether that's up, and beside each week how its tasks
// went, so a bigger count that came with more failed reviews shows as that.
import { useEffect, useState } from "react";
import { projectsOf, repoName, verdict, weekCells, weeksOf, type Trend, type TrendWeek } from "../nebula/metricsTrend";
import { loadTrend } from "../nebula/trendLoad";
import { RefreshButton } from "./RefreshButton";
import { keep, kept, useKept } from "./useKept";
import "./trend.css";

/** The last answer: coming back shows it while it's asked again. */
const LAST = "metrics.trend";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\.$/, "");
const day = (ms: number) => new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
const name = (w: TrendWeek) => (w.now ? "This week so far" : `Week of ${day(w.start)}`);

export function TrendView() {
  const [trend, setTrend] = useState((kept(LAST) as Trend | undefined) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(true);
  const [round, setRound] = useState(0);
  const [picked, setRepo] = useKept<string | null>("metrics.trend.repo", null);
  useEffect(() => {
    let current = true;
    setReading(true);
    setError(null);
    loadTrend()
      .then(
        (t) => {
          keep(LAST, t);
          if (current) setTrend(t);
        },
        (e) => current && setError(errText(e)),
      )
      .finally(() => current && setReading(false));
    return () => {
      current = false;
    };
  }, [round]);
  const again = () => setRound((n) => n + 1);
  const failed = error && (
    <p className="usage-empty" role="alert">
      Couldn&apos;t ask GitHub: {error}. {trend && "Showing the last count. "}
      <button className="link-btn" onClick={again}>
        Try again
      </button>
    </p>
  );
  if (!trend) return failed || <p className="usage-empty">Asking GitHub what you merged…</p>;
  const projects = projectsOf(trend.merged);
  const repo = projects.some((p) => p.repo === picked) ? picked : null;
  const weeks = weeksOf(trend, repo);
  if (!weeks.length) return failed || <p className="usage-empty">No pull requests of yours merged in the last 16 weeks. Each one counts here once it merges.</p>;
  const says = verdict(weeks);
  return (
    <>
      {failed}
      {trend.hubError && <p className="usage-note trend-note">The machine that keeps your metrics didn&apos;t answer ({trend.hubError.replace(/\.$/, "")}), so how tasks went is this machine&apos;s own.</p>}
      <section className="usage-card" aria-labelledby="trend-title">
        <header className="trend-head">
          <div>
            <h2 id="trend-title">{says.title}</h2>
            <p>{says.note}</p>
          </div>
          <div className="usage-controls">
            <select aria-label="Project" value={repo ?? ""} onChange={(e) => setRepo(e.target.value || null)}>
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.repo} value={p.repo}>
                  {repoName(p.repo)}
                </option>
              ))}
            </select>
            <RefreshButton busy={reading} says="Counting…" onClick={again} />
          </div>
        </header>
        <WeekBars weeks={weeks} split={repo === null} />
      </section>
      <section className="usage-card" aria-labelledby="trend-weeks">
        <header className="usage-card-head">
          <h2 id="trend-weeks">Week by week</h2>
        </header>
        <WeekTable weeks={weeks} />
        <p className="trend-foot">A count, not a size: a small fix and a big feature are one each, and work pushed without a pull request isn&apos;t in it. The last three columns are of the tasks Observatory watched, so older weeks have none.</p>
      </section>
    </>
  );
}

/** Merged a week; a hover or the keys show that week's projects. */
function WeekBars({ weeks, split }: { weeks: TrendWeek[]; split: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...weeks.map((w) => w.merged), 1);
  const shown = weeks[hover ?? weeks.length - 1] ?? weeks[weeks.length - 1];
  const more = shown.projects.length - 3;
  return (
    <div className="dbars-wrap">
      <p className="dbars-readout" aria-live="polite">
        <span className="dbars-day trend-week">{name(shown)}</span>
        <span className="dbars-val">{shown.merged} merged</span>
        {split && (
          <span className="dbars-tok">
            {shown.projects
              .slice(0, 3)
              .map((p) => `${repoName(p.repo)} ${p.merged}`)
              .join(" · ")}
            {more > 0 && ` · ${more} more`}
          </span>
        )}
      </p>
      <div className="dbars" role="list" aria-label="Pull requests merged each week" style={{ gridTemplateColumns: `repeat(${weeks.length}, 1fr)` }} onMouseLeave={() => setHover(null)}>
        {weeks.map((w, i) => (
          <div
            key={w.start}
            role="listitem"
            tabIndex={0}
            className={`dbar${hover === i ? " is-hover" : ""}${w.now ? " is-now" : ""}`}
            aria-label={`${name(w)}: ${w.merged} merged`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            <span className="dbar-fill" style={{ height: `${w.merged ? Math.max(2, (w.merged / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="dbars-axis" aria-hidden>
        <span>{day(weeks[0].start)}</span>
        <span>This week</span>
      </div>
    </div>
  );
}

function WeekTable({ weeks }: { weeks: TrendWeek[] }) {
  return (
    <table className="task-table">
      <thead>
        <tr>
          <th scope="col">Week of</th>
          {["Merged", "Start to merge", "Waited on you", "Failed a review"].map((h) => (
            <th key={h} scope="col" className="num">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...weeks].reverse().map((w) => {
          const c = weekCells(w);
          return (
            <tr key={w.start}>
              <td className="trend-when">{w.now ? "This week" : day(w.start)}</td>
              <td className="num">{w.merged}</td>
              <td className="num">{c.lead}</td>
              <td className="num">{c.waited}</td>
              <td className="num">{c.failed}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
