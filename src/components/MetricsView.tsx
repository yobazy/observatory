// Desktop › Metrics (S79): how you use Observatory on the desktop, the web and
// the phone, as pc counted it (metrics/report.rs): what you do most, how much
// of what you open you finish, time to answer, terminal fallbacks, errors and failed steps,
// reconnects and screens, for 7 or 30 days, by app and machine. In the Usage
// view's style: its tiles, cards, ranked bars and day bars.
import { useEffect, useRef, useState } from "react";
import { useOverlayKeys } from "./Overlay";
import { setState, useAppState } from "../nebula/store";
import { metricsHub, metricsOn, metricsSummary } from "../nebula/metricsDesktop";
import { durationText, type MetricsHome, type MetricsSummary, type MetricsTasks } from "../nebula/metricsSchema";
import { nameOf } from "../nebula/metricsWords";
import { modelName } from "../nebula/composerStrip";
import { changes, type Changes } from "../nebula/metricsChange";
import { errorPlace, homeLines, homeSpans, lastDay, screenLines, taskLines } from "../nebula/metricsRows";
import { ErrorAlerts } from "./ErrorAlerts";
import { Empty } from "./Marks";
import { RefreshButton } from "./RefreshButton";
import { useKept } from "./useKept";
import { PAGE, WeekView } from "./WeekView";
import "./metrics.css";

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

const PAGES = [
  { value: "numbers", label: "Numbers" },
  { value: "week", label: "Your week" },
] as const;

/** Screens listed before "All 15 screens". */
const SCREENS = 10;

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MetricsView({ onFix }: { onFix: (text: string, repo: string) => void }) {
  const { prefs } = useAppState();
  // Kept while the app runs: coming back finds the filters you picked.
  const [page, setPage] = useKept<"numbers" | "week">(PAGE, "numbers");
  const [days, setDays] = useKept<number>("metrics.days", 7);
  const [app, setApp] = useKept("metrics.app", "");
  const [machine, setMachine] = useKept("metrics.machine", "");
  // The last count that came back, with what it was asked for: another range
  // or filter's numbers never pass for the ones picked.
  const [got, setGot] = useState<{ asked: string; summary: MetricsSummary } | null>(null);
  // This period and the one before together, for the tiles' change.
  const [both, setBoth] = useState<{ asked: string; summary: MetricsSummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [reading, setReading] = useState(true);
  // Every machine seen while this is open: a count for one names only that one.
  const [machines, setMachines] = useState<string[]>(machine ? [machine] : []);
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const hub = metricsHub(prefs);
  const asked = `${days}:${app}:${machine}`;
  useEffect(() => {
    let current = true;
    setError(null);
    setReading(true);
    metricsSummary(days, { app: app || null, machine: machine || null }).then(
      (summary) => {
        if (!current) return;
        setReading(false);
        setGot({ asked, summary });
        setMachines((m) => [...new Set([...m, ...summary.apps.flatMap((a) => a.machine ?? [])])]);
        // After, so the page never waits for it; without it the tiles say less.
        metricsSummary(days * 2, { app: app || null, machine: machine || null }).then(
          (summary) => current && setBoth({ asked, summary }),
          () => {},
        );
      },
      (e) => {
        if (!current) return;
        setReading(false);
        setError(errText(e));
      },
    );
    return () => {
      current = false;
    };
  }, [asked, days, app, machine, hub?.url, round]);
  const counting = got !== null && got.asked !== asked;
  // The numbers before stay, dimmed, while the ones asked for are counted; not once that fails.
  const summary = got && !(counting && error) ? got.summary : null;
  const change = got && both?.asked === got.asked ? changes(got.summary, both.summary) : null;
  const again = () => setRound((n) => n + 1);
  const check = hub ? `Check that ${hub.name} is on and connected, then try again.` : "Try again; if it keeps failing, reopen Observatory.";

  return (
    <section className="usage metrics" aria-labelledby="metrics-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="metrics-title" ref={title} tabIndex={-1} title="How you use Observatory on the desktop, the web and the phone, to know what to improve.">
            Metrics
          </h1>
          {summary && (
            <p className="usage-sub">
              {summary.events.toLocaleString()} events in {summary.sessions} {summary.sessions === 1 ? "session" : "sessions"} · {summary.source === "hub" && hub ? `counted on ${hub.name}` : "this machine's own"}
            </p>
          )}
        </div>
        <div className="usage-controls">
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Page">
            {PAGES.map((p) => (
              <button key={p.value} role="radio" aria-checked={page === p.value} className={page === p.value ? "is-on" : ""} onClick={() => setPage(p.value)}>
                {p.label}
              </button>
            ))}
          </div>
          {page === "numbers" && (
            <>
              <select aria-label="Filter by app" value={app} onChange={(e) => setApp(e.target.value)}>
                {APPS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
              <select aria-label="Filter by machine" value={machine} onChange={(e) => setMachine(e.target.value)}>
                <option value="">All machines</option>
                {machines.map((m) => (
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
              <RefreshButton busy={reading} says="Counting…" onClick={again} />
            </>
          )}
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>
      {page === "week" ? (
        <div className="usage-body">
          <ErrorAlerts onFix={onFix} />
          <WeekView onFix={onFix} />
        </div>
      ) : !summary ? (
        error ? (
          <p className="usage-empty" role="alert">
            Couldn&apos;t read the metrics: {error.replace(/\.$/, "")}. {check}{" "}
            <button className="link-btn" onClick={again}>
              Try again
            </button>
          </p>
        ) : (
          <p className="usage-empty">Counting…</p>
        )
      ) : (
        <div className={`usage-body${counting ? " is-counting" : ""}`} aria-busy={counting}>
          {error && (
            <p className="usage-empty" role="alert">
              Couldn&apos;t refresh: {error.replace(/\.$/, "")}. Showing the last count. {check}{" "}
              <button className="link-btn" onClick={again}>
                Try again
              </button>
            </p>
          )}
          <ErrorAlerts onFix={onFix} />
          {!metricsOn(prefs) && <p className="usage-note">Off on this machine (Settings › Privacy), so nothing new is counted here.</p>}
          {summary.hubError && (
            <p className="usage-empty" role="alert">
              Couldn&apos;t reach {hub?.name ?? "pc"} ({summary.hubError}): showing this machine&apos;s own. Refresh tries it again.
            </p>
          )}
          {summary.events === 0 && !tasksEnded(summary.tasks) ? <Empty icon="gauge" line={`Nothing noted in these ${days} days yet. Tasks and answers get counted as you work.`} action={days === 7 ? { label: "Show 30 days", run: () => setDays(30) } : undefined} /> : <Body s={summary} change={change} />}
        </div>
      )}
    </section>
  );
}

function Body({ s, change }: { s: MetricsSummary; change: Changes | null }) {
  const [newTask, needsYou] = ["new_task", "needs_you"].map((n) => s.funnels.find((f) => f.name === n)?.steps ?? []);
  // What else you open and may not finish, without steps of its own.
  const others = s.abandoned.filter((a) => a.path !== "new_task" && a.path !== "needs_you");
  // Time to answer has its tile.
  const slowest = s.slowest.filter((t) => t.name !== "needs_you.answered");
  const wrong = s.errors.length + s.failedSteps.length + s.retries.length;
  const fallbacks = s.fallbacks.reduce((n, f) => n + f.count, 0);
  const [allScreens, setAllScreens] = useState(false);
  const screens = screenLines(s.screens);
  // By when it was counted, not by a clock that ticks. An older server doesn't say.
  const last = (at: number | undefined) => (at ? lastDay(at, s.until) : "–");
  return (
    <>
      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Time to answer</span>
          <span className="tile-value">{durationText(s.answer.medianMs)}</span>
          <span className="tile-note">
            {s.answer.count ? `half of ${s.answer.count} were quicker; 9 in 10 within ${durationText(s.answer.p90Ms)}` : "nothing answered yet"}
          </span>
          <Change text={change?.answer} />
          {s.answer.byVia.length > 1 && <span className="tile-note">{s.answer.byVia.map((v) => `${durationText(v.medianMs)} in the ${v.via}`).join(", ")}</span>}
        </div>
        <div className="tile">
          <span className="tile-label">New tasks you started</span>
          <span className="tile-value">{pct(newTask[1]?.count ?? 0, newTask[0]?.count ?? 0)}</span>
          <span className="tile-note">
            {newTask[1]?.count ?? 0} of the {newTask[0]?.count ?? 0} times you opened New task
          </span>
          <Change text={change?.started} />
        </div>
        <div className="tile" title={s.fallbacks.map((f) => `${f.app}, from the ${nameOf(f.from).toLowerCase()}: ${f.count}`).join("\n")}>
          <span className="tile-label">Went to the terminal instead</span>
          <span className="tile-value">{fallbacks}</span>
          <span className="tile-note">{s.fallbacks.reduce((n, f) => n + f.waiting, 0)} while it waited on you</span>
          <Change text={change?.terminal} />
        </div>
      </div>

      {/* Two columns, each closing up, so no card stretches to match the one beside it. */}
      <div className="usage-grid metrics-grid">
        <div>
          {s.tasks && <TasksCard t={s.tasks} />}
          {s.home && <HomeCard h={s.home} />}
          <Card id="m-workflows" title="What you do most">
            <Ranked rows={s.workflows.slice(0, 10).map((w) => ({ key: `${w.app}:${w.name}`, label: nameOf(w.name), tag: w.app, value: w.count, note: w.failed ? `${w.failed} failed` : "" }))} />
          </Card>
          {wrong > 0 && (
            <Card id="m-errors" title="Errors and failed steps">
              {s.errors.length > 0 && (
                <Table nums={2} head={["App", "Error", "Last", "Count"]} rows={s.errors.map((e) => [e.app, <Noted key="e" text={nameOf(e.kind ?? e.name)} note={errorPlace(e)} />, last(e.last), e.count])} />
              )}
              {s.failedSteps.length > 0 && (
                <Table nums={2} head={["App", "Action", "Last", "Count"]} rows={s.failedSteps.map((f) => [f.app, <Noted key="f" text={nameOf(f.name)} note={`Failed at: ${nameOf(f.step).toLowerCase()}`} />, last(f.last), f.count])} />
              )}
              {s.retries.length > 0 && (
                <p className="usage-note">Tried again within 5 minutes: {s.retries.map((r) => `${r.app} ${nameOf(r.name)} ${r.count}`).join(" · ")}</p>
              )}
            </Card>
          )}
          <Card id="m-screens" title="Screens" note="opens and time on each">
            <Table
              nums={3}
              head={["Screen", "Opens", "Median", "Total"]}
              rows={(allScreens ? screens : screens.slice(0, SCREENS)).map((x) => [
                <Noted key="s" text={nameOf(x.name)} note={x.apps.map((a) => (x.apps.length > 1 ? `${a.app} ${a.opens}` : a.app)).join(", ")} />,
                x.opens,
                x.median,
                durationText(x.totalMs),
              ])}
            />
            {screens.length > SCREENS && (
              <button className="link-btn" aria-expanded={allScreens} onClick={() => setAllScreens(!allScreens)}>
                {allScreens ? `Only the first ${SCREENS}` : `All ${screens.length} screens`}
              </button>
            )}
          </Card>
        </div>
        <div>
          <Card id="m-days" title="Per day" note="events">
            <DayBars daily={s.daily} />
          </Card>
          <Card id="m-slowest" title="What you wait for">
            <Table nums={3} head={["App", "Wait", "Median", "9 in 10", "Count"]} rows={slowest.map((t) => [t.app, nameOf(t.name), durationText(t.medianMs), durationText(s.timings.find((x) => x.app === t.app && x.name === t.name)?.p90Ms), t.count])} />
          </Card>
          <Card id="m-funnels" title="Opened, then finished">
            <Funnel title="New task" steps={newTask} />
            <Funnel title="Needs you" steps={needsYou} />
            {others.map((a) => (
              <Funnel key={a.path} title={nameOf(a.path)} steps={[{ name: "opened", count: a.opened }, { name: "finished", count: a.finished }]} />
            ))}
          </Card>
        </div>
      </div>

      {/* What takes a line gets a line, not a card. */}
      <p className="metrics-rest">
        {[
          s.reconnects.count
            ? `${s.reconnects.count} ${s.reconnects.count === 1 ? "reconnect" : "reconnects"}, ${durationText(s.reconnects.offlineMs)} offline in all: ${s.reconnects.byMachine.map((m) => `${m.machine} ${m.count}`).join(", ")}`
            : "No reconnects",
          !wrong && "no errors or failed steps",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </>
  );
}

const tasksEnded = (t: MetricsTasks | undefined) => (t ? t.merged + t.closed + t.noPr : 0);

/** What became of the tasks (S179). */
function TasksCard({ t }: { t: MetricsTasks }) {
  const more = [t.closed && `${t.closed} closed without merging`, t.noPr && `${t.noPr} ended with no pull request`].filter(Boolean);
  return (
    <Card id="m-tasks" title="How tasks went" note={`${t.merged} merged`}>
      {t.merged > 0 && (
        <>
          <Facts lines={taskLines(t)} />
          <Table
            nums={3}
            head={["Agent", "Merged", "Start to merge", "Failed a review"]}
            rows={t.agents.map((a) => [<Noted key="a" text={nameOf(a.agent)} note={a.model && modelName(a.model)} />, a.merged, durationText(a.leadMs), a.reviewed ? `${a.failedReview} of ${a.reviewed}` : "–"])}
          />
        </>
      )}
      {(more.length > 0 || !t.merged) && <p className="usage-note">{more.join(" · ") || "None ended in these days. Each is counted when its pull request merges or closes."}</p>}
    </Card>
  );
}

/** How Home's questions and Resume went (S192). */
function HomeCard({ h }: { h: MetricsHome }) {
  return (
    <Card id="m-home" title="Deciding on Home" note={`${h.reviews} ${h.reviews === 1 ? "question" : "questions"} shown`}>
      <Facts lines={homeLines(h)} />
      <Table nums={3} head={["When", "No thread opened", "First pick", "Arrived"]} rows={homeSpans(h).map((x) => [x.when, ...x.cells])} />
      <p className="usage-note">Times are yours with a question on screen, medians with how many they&apos;re from. Opening something from Resume doesn&apos;t prove work went on.</p>
    </Card>
  );
}

/** One line each: what, its number, what that's of. */
function Facts({ lines }: { lines: { what: string; value: string; of: string }[] }) {
  return (
    <dl className="metrics-facts">
      {lines.map((l) => (
        <div key={l.what}>
          <dt>{l.what}</dt>
          <dd>
            <b>{l.value}</b> <span>{l.of}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Against the period before; nothing while there's none to compare. */
function Change({ text }: { text: string | null | undefined }) {
  return text ? <span className="tile-note metrics-change">{text}</span> : null;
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

/** What a row is, with a quieter line under it. */
function Noted({ text, note }: { text: string; note: string | null }) {
  return (
    <>
      {text}
      {note && <span className="metrics-under">{note}</span>}
    </>
  );
}

/** `nums`: how many of the last columns are numbers, set to the right. */
function Table({ head, rows, nums }: { head: string[]; rows: React.ReactNode[][]; nums: number }) {
  const num = (i: number) => (i >= head.length - nums ? "num" : undefined);
  if (!rows.length) return <p className="usage-empty">None.</p>;
  return (
    <table className="task-table">
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={h} scope="col" className={num(i)}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={num(j)}>
                {c}
              </td>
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
          <div className="pbar" title={`${r.tag ? `${r.tag}: ` : ""}${r.label}, ${r.value}${r.note ? `, ${r.note}` : ""}`}>
            <span className="pbar-label">
              {r.label}
              {r.tag && <span className="pbar-tag">{r.tag}</span>}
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
          label: nameOf(st.name),
          tag: "",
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
      <div className="dbars" role="list" aria-label="Events per day" style={{ gridTemplateColumns: `repeat(${daily.length}, 1fr)` }} onMouseLeave={() => setHover(null)}>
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
