import { useEffect, useMemo, useRef, useState } from "react";
import { useKept } from "./useKept";
import { useOverlayKeys } from "./Overlay";
import { Limits } from "./Limits";
import { refreshLimits } from "../nebula/limitsLoad";
import { RailButton } from "./RailButton";
import { RefreshButton } from "./RefreshButton";
import { useMachines } from "../web/machineWatch";
import { budgetLevel, budgets } from "../nebula/budget";
import { budgetHold, topLine } from "../nebula/budgetHold";
import { savePrefs } from "../nebula/theme";
import { listedProject, setState, threadListedUnder, useAppState } from "../nebula/store";
import { KIND_LABEL, relativeTime } from "../nebula/status";
import {
  compact,
  mergeReports,
  money,
  refreshElsewhere,
  refreshUsage,
  summarize,
  useUsageElsewhere,
  type ProjectRow,
  type UsageSummary,
  type UsageReport,
  type UsageSource,
} from "../nebula/usage";

import { lastDay } from "../nebula/metricsRows";
import type { AgentKind } from "../nebula/types";
import { Empty } from "./Marks";

const RANGES = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
] as const;

/** This machine, in the machine filter: no machine has this name. */
const HERE = "\n";

/** Known costs and token usage across local agent histories. */
function spend(t: { cost: number; unpricedTokens: number }): string {
  return t.unpricedTokens ? (t.cost ? `${money(t.cost)}+` : "Unpriced") : money(t.cost);
}

/** "28%", and "<1%" for a little rather than none. */
function share(n: number, of: number): string {
  const p = of ? (n / of) * 100 : 0;
  return p > 0 && p < 0.5 ? "<1%" : `${Math.round(p)}%`;
}

/** When a task last ran, from the hour its use was counted in: all that's
 *  known of the hour we're in is that it was in it. */
const lastUsed = (hour: number) => (Date.now() / 1000 - hour < 3_600 ? "this hour" : relativeTime(hour * 1000));

export function UsageView() {
  const state = useAppState();
  // Kept while the app runs: coming back finds the range and filter you picked.
  const [days, setDays] = useKept<number>("usage.days", 7);
  const [project, setProject] = useKept<string | null>("usage.project", null);
  const [source, setSource] = useKept<AgentKind | null>("usage.source", null);
  const [reading, setReading] = useState(false);
  // Which machine's: "" all of them, HERE this one, else by name.
  const [machine, setMachine] = useKept("usage.machine", "");
  const hubs = Object.entries(state.hubs);
  useUsageElsewhere(hubs.filter(([, h]) => h.state === "connected").map(([name]) => name).join(" "));
  const others = state.usageElsewhere;
  const read = hubs.map(([name]) => name).filter((name) => others[name]?.report);
  const only = machine === HERE || read.includes(machine) ? machine : "";
  const report = useMemo(() => {
    if (!state.usage) return null;
    const all = [{ machine: null as string | null, report: state.usage }, ...read.map((name) => ({ machine: name, report: others[name].report! }))];
    return mergeReports(only ? all.filter((r) => (r.machine ?? HERE) === only) : all);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.usage, others, read.join(" "), only]);
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const summary = useMemo(
    () => (report ? summarize(report, state, { days, project, source, listed: (id) => listedProject(state, id) }) : null),
    // Worktrees and agents decide attribution, and the minute when a window
    // has run out; git polls and the like don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [report, state.worktrees, state.agents, state.projects, state.minute, days, project, source],
  );
  const selectedSource = report?.sources.find((s) => s.source === source);
  const unavailable = selectedSource && selectedSource.status !== "available" && !summary?.range.tokens;
  const machines = useMachines();
  // Which machines the totals are, once there's more than one.
  const here = machines?.peers.length ? machines.here : "This machine";
  const whose = only === HERE ? here : only || [here, ...read].join(" and ");
  // The ones left out of them, and why.
  const missing = only
    ? []
    : (machines?.peers ?? []).map((m) => m.name).filter((name) => !read.includes(name)).map((name) => {
        const [link, got] = [state.hubs[name], others[name]];
        // A web page is one machine's own: it joins no others.
        if (!link) return `What agents use on ${name} isn't counted here.`;
        return got?.error ? `${name} couldn't be read, so its agents aren't counted.` : link.state === "connected" ? `Reading ${name}…` : `${name} can't be reached, so its agents aren't counted.`;
      });
  // Counted from an earlier read, as it can't be asked now.
  const old = read.filter((name) => (!only || only === name) && (others[name].error || state.hubs[name].state !== "connected"));
  const filtered = project ? summary?.projects.find((p) => p.key === project)?.label : null;
  // A project picked on a machine that's since been removed is nobody's now.
  const gone = !!project && !project.startsWith("cwd:") && !!summary && !summary.projects.some((p) => p.key === project && (p.project || p.tokens > 0));
  useEffect(() => {
    if (gone) setProject(null);
  }, [gone, setProject]);

  return (
    <section className="usage usage-page" aria-labelledby="usage-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1
            id="usage-title"
            ref={title}
            tabIndex={-1}
            title="Tokens used by your agents, with recorded costs or standard API estimates. Subscription charges and plan limits are separate."
          >
            Agent usage
          </h1>
          <p className="usage-sub">{whose}&apos;s agents, estimated at API prices: not what you&apos;re billed</p>
        </div>
        <div className="usage-controls">
          {read.length > 0 && (
            <select aria-label="Filter usage by machine" value={only} onChange={(e) => (setMachine(e.target.value), setProject(null))}>
              <option value="">All machines</option>
              <option value={HERE}>{here}</option>
              {read.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          )}
          <select
            aria-label="Filter usage by agent"
            value={source ?? ""}
            onChange={(e) => {
              setSource((e.target.value || null) as AgentKind | null);
              setProject(null);
            }}
          >
            <option value="">All agents</option>
            {Object.entries(KIND_LABEL).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r.days}
                role="radio"
                aria-checked={days === r.days}
                className={days === r.days ? "is-on" : ""}
                onClick={() => setDays(r.days)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={() => setState({ view: "metrics" })} title="How you use Observatory itself: what you do most, what you wait for, and errors">
            Metrics
          </button>
          <RefreshButton
            busy={reading}
            says="Reading…"
            onClick={() => {
              setReading(true);
              void Promise.all([refreshUsage(), refreshElsewhere(), refreshLimits(true)]).finally(() => setReading(false));
            }}
          />
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      {!summary ? (
        <p className="usage-empty">
          {state.usageError ? `Couldn't read usage: ${state.usageError} ` : "Reading local agent usage…"}
          {state.usageError && <button className="link-btn" onClick={() => void refreshUsage()}>Try again</button>}
        </p>
      ) : (
        <div className="usage-body">
          {state.usageError && <p className="usage-empty" role="alert">Refresh failed: {state.usageError}. Showing the last report.</p>}
          {unavailable ? (
            <p className="usage-empty">
              {KIND_LABEL[selectedSource.source]}: {selectedSource.status === "unsupported"
                ? "usage collection is not supported yet."
                : selectedSource.status === "error"
                  ? "the local usage source could not be read."
                  : "no local history was found."}
            </p>
          ) : <Tiles summary={summary} days={days} filtered={filtered ?? null} />}
          {(missing.length > 0 || old.length > 0) && (
            <p className="usage-elsewhere">
              {[...missing, ...old.map((name) => `${name} can't be read now: its part is from ${lastDay(others[name].at, Date.now()).replace("Y", "y")}.`)].join(" ")}
            </p>
          )}
          {summary.range.unpricedTokens > 0 && (
            <p className="usage-note">
              {compact(summary.range.unpricedTokens)} tokens have no known price.
              Cost totals and budgets exclude them; + marks partial costs.
            </p>
          )}
          <Limits />
          {report && (
            <SourceCoverage report={report} days={days} selected={source} onSelect={(kind) => {
              setSource(source === kind ? null : kind);
              setProject(null);
            }} />
          )}
          <div className="usage-grid">
            <section className="usage-card" aria-labelledby="by-project">
              <header className="usage-card-head">
                <h2 id="by-project">By project</h2>
                {project && (
                  <button className="link-btn" onClick={() => setProject(null)}>
                    Show all
                  </button>
                )}
              </header>
              <ProjectBars
                rows={summary.projects}
                total={summary.projects.reduce((sum, p) => sum + p.cost, 0)}
                selected={project}
                onSelect={(k) => setProject(k === project ? null : k)}
              />
            </section>

            <section className="usage-card" aria-labelledby="per-day">
              <header className="usage-card-head">
                <h2 id="per-day">Per day</h2>
                <span className="usage-note">last {summary.daily.length} days{filtered ? `, ${filtered}` : ""}</span>
              </header>
              <DailyBars daily={summary.daily} />
            </section>
          </div>

          <Budgets here={read.length ? here : null} />

          <section className="usage-card" aria-labelledby="by-task">
            <header className="usage-card-head">
              <h2 id="by-task">Heaviest tasks{filtered ? ` in ${filtered}` : ""}</h2>
            </header>
            <TaskTable summary={summary} />
          </section>

          {report && (
            <p className="usage-foot">
              Read from {report.files.toLocaleString()} history {report.files === 1 ? "file" : "files"} on {only || !read.length ? (only && only !== HERE ? only : "this machine") : whose}, at standard model rates. Service tiers and long prompts can
              cost more; each provider&apos;s dashboard has the bill.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function SourceCoverage({ report, days, selected, onSelect }: {
  report: UsageReport; days: number; selected: AgentKind | null; onSelect: (source: AgentKind) => void;
}) {
  const state = useAppState();
  const totals = useMemo(
    () => new Map(report.sources.map((s) => [s.source, summarize(report, state, { days, source: s.source }).range])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [report, state.worktrees, state.agents, state.projects, state.minute, days],
  );
  // A card for each agent with something to say; the rest in a line.
  const quiet = (s: UsageSource) => s.source !== selected && !totals.get(s.source)!.tokens && (s.status === "unsupported" || s.status === "empty");
  const named = (status: UsageSource["status"]) =>
    report.sources.filter((s) => quiet(s) && s.status === status).map((s) => KIND_LABEL[s.source]).join(", ");
  const [empty, unsupported] = [named("empty"), named("unsupported")];
  return (
    <section className="usage-card" aria-labelledby="usage-sources-title">
      <header className="usage-card-head">
        <h2 id="usage-sources-title">By agent</h2>
        <span className="usage-note">all projects</span>
      </header>
      <div className="usage-sources">
        {report.sources.filter((s) => !quiet(s)).map((s) => {
          const total = totals.get(s.source)!;
          const status = s.status === "unsupported" ? "Not supported yet"
            : s.status === "error" ? "Couldn’t read source"
              : s.status === "empty" ? "No local history found"
                : total.tokens ? `${compact(total.tokens)} tokens` : "No usage in this range";
          const unavailable = s.status !== "available" && !total.tokens;
          return (
            <button
              key={s.source}
              className={`usage-source${selected === s.source ? " is-selected" : ""}`}
              aria-pressed={selected === s.source}
              onClick={() => onSelect(s.source)}
              title={[s.detail, ...s.roots].filter(Boolean).join("\n")}
            >
              <span className="usage-source-name">{KIND_LABEL[s.source]}</span>
              <span className="usage-source-cost">{unavailable ? "—" : spend(total)}</span>
              <span className="usage-source-status">{status}</span>
            </button>
          );
        })}
      </div>
      {(empty || unsupported) && (
        <p className="usage-quiet">
          {[empty && `No history here: ${empty}`, unsupported && `Not counted yet: ${unsupported}`].filter(Boolean).join(". ")}.
        </p>
      )}
    </section>
  );
}

/** Budgets you'd like to stay under, and how close you are: set right
 *  where you look at spend. Saved with the desktop prefs. */
function Budgets({ here }: { here: string | null }) {
  const state = useAppState();
  const list = useMemo(
    () => budgets(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.prefs, state.minute],
  );
  const { prefs } = state;
  const field = (kind: "dailyBudget" | "weeklyBudget", label: string) => (
    <label className="budget-field">
      <span>{label}</span>
      <span className="budget-input">
        $
        <input
          // Re-read when the pref changes elsewhere (or loads late).
          key={prefs[kind] ?? "none"}
          type="number"
          min={0}
          step={5}
          inputMode="decimal"
          defaultValue={prefs[kind] ?? ""}
          placeholder="none"
          aria-label={`${label} budget in dollars`}
          onBlur={(e) => {
            const v = Number(e.target.value);
            const next = e.target.value.trim() && v > 0 ? v : undefined;
            if (next !== prefs[kind]) void savePrefs({ ...prefs, [kind]: next });
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </span>
    </label>
  );
  return (
    <section className="usage-card budgets" aria-labelledby="budgets-title">
      <header className="usage-card-head">
        <h2 id="budgets-title">Budgets</h2>
        <span className="usage-note">all agents{here && ` on ${here} only`} · known costs only</span>
      </header>
      <div className="budget-row">
        {field("dailyBudget", "Daily")}
        {field("weeklyBudget", "Last 7 days")}
        <div className="budget-bars">
          {list.length === 0 ? (
            <p className="usage-note">Set one to see how close you are. Over it, Dispatch&apos;s waiting tasks hold; running threads go on.</p>
          ) : (
            list.map((b) => (
              <div key={b.kind} className={`budget-bar${b.share >= 1 ? " is-over" : b.share >= 0.8 ? " is-near" : ""}`}>
                <span className="budget-bar-label">
                  {b.kind === "daily" ? "Today" : "Last 7 days"}: {money(b.spent)} of {money(b.budget)}
                  {b.top.length > 0 && <span className="budget-bar-top"> · {topLine(b)}</span>}
                </span>
                <span className="pbar-track" aria-hidden>
                  <span className="pbar-fill" style={{ width: `${Math.min(100, b.share * 100)}%` }} />
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

function Tiles({ summary, days, filtered }: { summary: UsageSummary; days: number; filtered: string | null }) {
  const b = summary.block;
  // Early in the day it reaches back past midnight, and can come to more than Today.
  const since = b && new Date(b.start * 1000).toDateString() !== new Date(b.end * 1000).toDateString() ? new Date(b.start * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  const where = filtered ? `, ${filtered}` : "";
  return (
    <div className="tiles">
      <div className="tile">
        <span className="tile-label">Today{where}</span>
        <span className="tile-value">{spend(summary.today)}</span>
        <span className="tile-note">{compact(summary.today.tokens)} tokens{summary.yesterday.tokens > 0 && ` · ${spend(summary.yesterday)} by this hour yesterday`}</span>
      </div>
      <div className="tile" title="This hour and the four before it">
        <span className="tile-label">Last 5 hours{filtered ? ", all projects" : ""}</span>
        <span className="tile-value">{b ? spend(b) : "$0"}</span>
        <span className="tile-note">{compact(b?.tokens ?? 0)} tokens{since && ` · since ${since} yesterday`}</span>
      </div>
      {days > 1 && (
        <div className="tile">
          <span className="tile-label">Last {days} days{where}</span>
          <span className="tile-value">{spend(summary.range)}</span>
          {/* The logs are read 30 days back: 30 have nothing to be set against. */}
          <span className="tile-note">{compact(summary.range.tokens)} tokens{days <= 7 && summary.before.tokens > 0 && ` · ${spend(summary.before)} the ${days} before`}</span>
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars: one hue, since rank already carries identity. */
function ProjectBars({
  rows,
  total,
  selected,
  onSelect,
}: {
  rows: ProjectRow[];
  total: number;
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  if (!rows.length) return <Empty icon="gauge" line="No usage in this range. Each project's spend shows here once its threads run." />;
  const tokenMode = total === 0 && rows.some((r) => r.tokens > 0);
  const amount = (r: ProjectRow) => tokenMode ? r.tokens : r.cost;
  const max = Math.max(...rows.map(amount), 1);
  const denominator = tokenMode ? rows.reduce((n, r) => n + r.tokens, 0) : total;
  // The first eight, and the one picked wherever it ranks.
  const shown = rows.filter((r, i) => i < 8 || r.key === selected);
  const rest = rows.filter((r) => !shown.includes(r));
  const restCost = rest.reduce((t, r) => ({ cost: t.cost + r.cost, unpricedTokens: t.unpricedTokens + r.unpricedTokens }), { cost: 0, unpricedTokens: 0 });
  return (
    <ul className="pbars" aria-label={tokenMode ? "Projects by tokens" : "Projects by known cost"}>
      {shown.map((r) => (
        <li key={r.key}>
          <button
            className={`pbar${selected === r.key ? " is-selected" : ""}`}
            onClick={() => onSelect(r.key)}
            aria-pressed={selected === r.key}
            title={`${r.label}: ${spend(r)}, ${compact(r.tokens)} tokens, ${r.responses} responses${r.project ? "" : " (outside nebula)"}`}
          >
            <span className="pbar-label">
              {r.label}
              {!r.project && <span className="pbar-tag">not in nebula</span>}
            </span>
            <span className="pbar-value">
              {spend(r)}
              <span className="pbar-share">{share(amount(r), denominator)}{tokenMode ? " tokens" : ""}</span>
            </span>
            <span className="pbar-track" aria-hidden>
              <span className="pbar-fill" style={{ width: `${amount(r) ? Math.max(1.5, (amount(r) / max) * 100) : 0}%` }} />
            </span>
          </button>
        </li>
      ))}
      {rest.length > 0 && (
        <li className="pbar-rest">
          {rest.length} more, {spend(restCost)}
        </li>
      )}
    </ul>
  );
}

/** Spend per day. A hover (or focus) on a bar shows its numbers. */
function DailyBars({ daily }: { daily: UsageSummary["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const tokenMode = daily.every((d) => d.cost === 0) && daily.some((d) => d.tokens > 0);
  const amount = (d: UsageSummary["daily"][number]) => tokenMode ? d.tokens : d.cost;
  const max = Math.max(...daily.map(amount), 0.01);
  const fmt = (day: number) =>
    new Date(day * 1000).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  const shown = hover !== null ? daily[hover] : daily[daily.length - 1];

  return (
    <div className="dbars-wrap">
      <p className="dbars-readout" aria-live="polite">
        <span className="dbars-day">{hover !== null ? fmt(shown.day) : "Today"}</span>
        <span className="dbars-val">{spend(shown)}</span>
        <span className="dbars-tok">{compact(shown.tokens)} tokens</span>
      </p>
      <div className="dbars" role="list" aria-label={tokenMode ? "Daily tokens" : "Daily known cost"} style={{ gridTemplateColumns: `repeat(${daily.length}, 1fr)` }} onMouseLeave={() => setHover(null)}>
        {daily.map((d, i) => (
          <div
            key={d.day}
            role="listitem"
            tabIndex={0}
            className={`dbar${hover === i ? " is-hover" : ""}`}
            aria-label={`${fmt(d.day)}: ${spend(d)}, ${compact(d.tokens)} tokens`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            <span className="dbar-fill" style={{ height: `${amount(d) ? Math.max(2, (amount(d) / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="dbars-axis" aria-hidden>
        <span>{new Date(daily[0].day * 1000).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function TaskTable({ summary }: { summary: UsageSummary }) {
  const rows = summary.tasks.slice(0, 12);
  if (!rows.length) return <Empty icon="gauge" line="No tasks in this range. Each task's tokens and cost list here once it runs." />;
  return (
    <table className="task-table usage-tasks">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Where</th>
          <th scope="col">Agent / model</th>
          <th scope="col" className="num">Tokens</th>
          <th scope="col" className="num">Est. cost</th>
          <th scope="col" className="num">Last</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.key}>
            <td>
              {t.agent ? (
                <button
                  className="link-btn task-link"
                  onClick={() => {
                    const agent = t.agent!;
                    setState((s) => ({
                      view: "sessions",
                      selectedProject: threadListedUnder(s, agent) ?? s.selectedProject,
                      selectedSession: { Agent: agent.id },
                    }));
                  }}
                >
                  {t.label}
                </button>
              ) : (
                <span className="task-plain" title={t.key}>
                  {t.label}
                </span>
              )}
            </td>
            <td className="task-where">{t.where}</td>
            <td className="task-model"><span className="task-agent">{KIND_LABEL[t.source]}</span>{t.models.map((m) => m.replace(/^claude-/, "")).join(", ")}</td>
            <td className="num">{compact(t.tokens)}</td>
            <td className="num">{spend(t)}</td>
            <td className="num task-last">{lastUsed(t.last)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Usage on the app rail: today's spend, or how near a budget is, on hover,
 *  with a dot once a budget is near or over; opens the full view. */
export function UsageRailButton() {
  const state = useAppState();
  const today = useMemo(
    () => (state.usage ? summarize(state.usage, state, { days: 1 }).today : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.minute],
  );
  const on = state.view === "usage";
  const budget = useMemo(
    () => budgets(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.usage, state.prefs, state.minute],
  );
  const level = budgetLevel(budget);
  const worst = budget.reduce<(typeof budget)[number] | null>((w, b) => (!w || b.share > w.share ? b : w), null);
  const over = budgetHold(budget);
  const now =
    level && worst
      ? `${Math.round(worst.share * 100)}% of ${worst.kind} budget`
      : today
        ? `${spend(today)} today${Object.keys(state.hubs).length ? " on this machine" : ""}`
        : state.usage
          ? "No usage today"
          : "";
  const hold = over ? `Holding new tasks: Dispatch's pending tasks wait until spend is back under budget.${over.top.length > 0 ? ` ${topLine(over)}` : ""}` : "";
  return (
    <RailButton
      label="Usage"
      keys="⌘U"
      aria="Meta+U"
      detail={[now, hold].filter(Boolean).join(". ") || "What your agents have spent, by project, day and task, against your budgets"}
      on={on}
      onClick={() => setState({ view: on ? "sessions" : "usage" })}
      dot={over ? "bad" : level === "near" ? "warn" : level === "over" ? "bad" : null}
    >
      <UsageGlyph />
    </RailButton>
  );
}

/** A gauge: Usage. */
function UsageGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.6-3.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
