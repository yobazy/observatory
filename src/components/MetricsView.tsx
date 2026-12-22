// Desktop › Metrics (S79): how you use Observatory on the desktop, the web and
// the phone, as pc counted it (metrics/report.rs): top workflows, the two
// funnels, time to answer, terminal fallbacks, errors and failed steps,
// reconnects and screens, for 7 or 30 days, by app and machine. In the Usage
// view's style: its tiles, cards, ranked bars and day bars.
import { useCallback, useEffect, useRef, useState } from "react";
import { useOverlayKeys } from "./Overlay";
import { setState, useAppState } from "../nebula/store";
import { metricsHub, metricsOn, metricsSummary } from "../nebula/metricsDesktop";
import { durationText, words, type MetricsSummary } from "../nebula/metricsSchema";
import { Empty } from "./Marks";

const RANGES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
] as const;
const APPS = [
  { value: "", label: "All apps" },
  { value: "desktop", label: "Desktop" },
  { value: "web", label: "Web" },
  { value: "phone", label: "Phone" },
] as const;

/** Events by app, the machines summed: "web 28 · phone 40". */
const byApp = (s: MetricsSummary) =>
  ["desktop", "web", "phone"].flatMap((app) => {
    const n = s.apps.filter((a) => a.app === app).reduce((t, a) => t + a.events, 0);
    return n ? [`${app} ${n}`] : [];
  });
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MetricsView() {
  const { prefs } = useAppState();
  const [days, setDays] = useState<number>(7);
  const [app, setApp] = useState("");
  const [machine, setMachine] = useState("");
  const [summary, setSummary] = useState<MetricsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const hub = metricsHub(prefs);
  const load = useCallback(() => {
    setError(null);
    metricsSummary(days, { app: app || null, machine: machine || null }).then(setSummary, (e) => setError(errText(e)));
  }, [days, app, machine]);
  useEffect(load, [load, hub?.url]);
  const machines = [...new Set((summary?.apps ?? []).map((a) => a.machine).filter((m): m is string => !!m))];

  return (
    <section className="usage metrics" aria-labelledby="metrics-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="metrics-title" ref={title} tabIndex={-1} title="How you use Observatory on the desktop, the web and the phone, to know what to improve.">
            Metrics
          </h1>
          {summary && <p className="usage-sub">{summary.source === "hub" && hub ? `Counted on ${hub.name}` : "This machine's own"}</p>}
        </div>
        <div className="usage-controls">
          <select aria-label="Filter by app" value={app} onChange={(e) => setApp(e.target.value)}>
            {APPS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
          <select aria-label="Filter by machine" value={machine} onChange={(e) => setMachine(e.target.value)}>
            <option value="">All machines</option>
            {[...new Set([...machines, machine].filter(Boolean))].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r.days} role="radio" aria-checked={days === r.days} className={days === r.days ? "is-on" : ""} onClick={() => setDays(r.days)}>
                {r.label}
              </button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={load}>
            Refresh
          </button>
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>
      {!summary ? (
        <p className="usage-empty">{error ? `Couldn't read the metrics: ${error}` : "Counting…"}</p>
      ) : (
        <div className="usage-body">
          {!metricsOn(prefs) && <p className="usage-note">Workflow metrics are off on this machine (Settings › Privacy): nothing new is noted here.</p>}
          {summary.hubError && (
            <p className="usage-empty" role="alert">
              Couldn&apos;t reach {hub?.name ?? "pc"} ({summary.hubError}): showing this machine&apos;s own.
            </p>
          )}
          {summary.events === 0 ? <Empty icon="gauge" line={`Nothing noted in these ${days} days yet. Tasks and answers get counted as you work.`} action={days === 7 ? { label: "Show 30 days", run: () => setDays(30) } : undefined} /> : <Body s={summary} />}
        </div>
      )}
    </section>
  );
}

function Body({ s }: { s: MetricsSummary }) {
  const [newTask, needsYou] = ["new_task", "needs_you"].map((n) => s.funnels.find((f) => f.name === n)?.steps ?? []);
  const fallbacks = s.fallbacks.reduce((n, f) => n + f.count, 0);
  return (
    <>
      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Last {s.days} days</span>
          <span className="tile-value">{s.events}</span>
          <span className="tile-note">
            events in {s.sessions} sessions · {byApp(s).join(" · ")}
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">Time to answer</span>
          <span className="tile-value">{durationText(s.answer.medianMs)}</span>
          <span className="tile-note">
            median of {s.answer.count}, p90 {durationText(s.answer.p90Ms)}
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">New task → thread</span>
          <span className="tile-value">{pct(newTask[2]?.count ?? 0, newTask[0]?.count ?? 0)}</span>
          <span className="tile-note">
            {newTask[0]?.count ?? 0} opened, {newTask[1]?.count ?? 0} started
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">Terminal fallbacks</span>
          <span className="tile-value">{fallbacks}</span>
          <span className="tile-note">{s.fallbacks.reduce((n, f) => n + f.waiting, 0)} while it waited on you</span>
        </div>
      </div>

      <div className="usage-grid">
        <Card id="m-workflows" title="Top workflows" note="what you do most, failed in the bar's note">
          <Ranked rows={s.workflows.slice(0, 10).map((w) => ({ key: `${w.app}:${w.name}`, label: `${words(w.name)}`, tag: w.app, value: w.count, note: w.failed ? `${w.failed} failed` : "" }))} />
        </Card>
        <Card id="m-days" title="Per day" note="events, by app">
          <DayBars daily={s.daily} />
        </Card>
      </div>

      <div className="usage-grid">
        <Card id="m-funnels" title="Funnels">
          <Funnel title="New task" steps={newTask} />
          <Funnel title="Needs you" steps={needsYou} />
        </Card>
        <Card id="m-answer" title="Time to answer" note="a thread starting to wait → your first key to it">
          <Table
            head={["From", "Answers", "Median"]}
            rows={s.answer.byVia.map((v) => [v.via, v.count, durationText(v.medianMs)])}
          />
          <Table head={["App", "Slowest", "Median", "p90", "Count"]} rows={s.slowest.map((t) => [t.app, words(t.name), durationText(t.medianMs), durationText(s.timings.find((x) => x.app === t.app && x.name === t.name)?.p90Ms), t.count])} />
        </Card>
      </div>

      <div className="usage-grid">
        <Card id="m-fallbacks" title="Terminal fallbacks" note="the raw terminal opened from a reader">
          <Table head={["App", "From", "Count", "Waiting on you"]} rows={s.fallbacks.map((f) => [f.app, f.from, f.count, f.waiting])} />
        </Card>
        <Card id="m-abandoned" title="Most abandoned" note="opened, then left without finishing">
          <Table head={["Path", "Opened", "Finished", "Left"]} rows={s.abandoned.map((a) => [words(a.path), a.opened, a.finished, pct(a.opened - a.finished, a.opened)])} />
        </Card>
      </div>

      <div className="usage-grid">
        <Card id="m-errors" title="Errors and failed steps">
          <Table head={["App", "Where", "Kind", "Count"]} rows={s.errors.map((e) => [e.app, e.name, e.kind ?? "–", e.count])} />
          <Table head={["App", "Action", "Failed at", "Count"]} rows={s.failedSteps.map((f) => [f.app, words(f.name), f.step, f.count])} />
          {s.retries.length > 0 && (
            <p className="usage-note">Tried again within 5 minutes: {s.retries.map((r) => `${r.app} ${words(r.name)} ${r.count}`).join(" · ")}</p>
          )}
        </Card>
        <Card id="m-reconnects" title="Reconnects">
          {s.reconnects.count ? (
            <p className="usage-note">
              {s.reconnects.count} reconnects, {durationText(s.reconnects.offlineMs)} offline in all (median {durationText(s.reconnects.medianMs)}):{" "}
              {s.reconnects.byMachine.map((m) => `${m.machine} ${m.count}`).join(" · ")}
            </p>
          ) : (
            <p className="usage-empty">None.</p>
          )}
        </Card>
      </div>

      <Card id="m-screens" title="Screens" note="opens and time on each">
        <Table head={["App", "Screen", "Opens", "Median", "Total"]} rows={s.screens.map((x) => [x.app, words(x.name), x.opens, durationText(x.medianMs), durationText(x.totalMs)])} />
      </Card>
    </>
  );
}

function Card({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="usage-card" aria-labelledby={id}>
      <header className="usage-card-head">
        <h2 id={id}>{title}</h2>
        {note && <span className="usage-note">{note}</span>}
      </header>
      {children}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return <p className="usage-empty">None.</p>;
  return (
    <table className="task-table">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Ranked horizontal bars, as the Usage view's projects. */
function Ranked({ rows }: { rows: { key: string; label: string; tag: string; value: number; note: string }[] }) {
  if (!rows.length) return <p className="usage-empty">None.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="pbars">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="pbar" title={`${r.tag}: ${r.label}, ${r.value}${r.note ? `, ${r.note}` : ""}`}>
            <span className="pbar-label">
              {r.label}
              <span className="pbar-tag">{r.tag}</span>
            </span>
            <span className="pbar-value">
              {r.value}
              {r.note && <span className="pbar-share">{r.note}</span>}
            </span>
            <span className="pbar-track" aria-hidden>
              <span className="pbar-fill" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%` }} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Funnel({ title, steps }: { title: string; steps: { name: string; count: number }[] }) {
  const first = steps[0]?.count ?? 0;
  return (
    <div className="metrics-funnel">
      <h3>{title}</h3>
      <Ranked
        rows={steps.map((st, i) => ({
          key: st.name,
          label: words(st.name),
          tag: i ? pct(st.count, steps[i - 1].count) : "",
          value: st.count,
          note: i ? `${pct(st.count, first)} of opened` : "",
        }))}
      />
    </div>
  );
}

/** Events per day, as the Usage view's day bars; a hover shows the day's apps. */
function DayBars({ daily }: { daily: MetricsSummary["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!daily.length) return <p className="usage-empty">None.</p>;
  const total = (d: (typeof daily)[number]) => d.desktop + d.web + d.phone;
  const max = Math.max(...daily.map(total), 1);
  const shown = daily[hover ?? daily.length - 1];
  const fmt = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return (
    <div className="dbars-wrap">
      <p className="dbars-readout" aria-live="polite">
        <span className="dbars-day">{hover !== null ? fmt(shown.day) : "Today"}</span>
        <span className="dbars-val">{total(shown)}</span>
        <span className="dbars-tok">
          desktop {shown.desktop} · web {shown.web} · phone {shown.phone}
        </span>
      </p>
      <div className="dbars" role="list" aria-label="Events per day" onMouseLeave={() => setHover(null)}>
        {daily.map((d, i) => (
          <div
            key={d.day}
            role="listitem"
            tabIndex={0}
            className={`dbar${hover === i ? " is-hover" : ""}`}
            aria-label={`${fmt(d.day)}: ${total(d)} events`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            <span className="dbar-fill" style={{ height: `${total(d) ? Math.max(2, (total(d) / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="dbars-axis" aria-hidden>
        <span>{fmt(daily[0].day)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}
